import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    EmbedBuilder,
    ModalBuilder,
    PermissionFlagsBits,
    REST,
    Routes,
    StringSelectMenuBuilder,
    TextInputBuilder,
    TextInputStyle,
    ThreadAutoArchiveDuration
} from "discord.js";
import { client, config, supabase } from "./config.js";
import { createPendingReviewRepository } from "./pendingReviewRepository.js";
import { createReviewNotifications } from "./reviewNotifications.js";
import { startReviewScheduler } from "./scheduler.js";

const prirazeniCache = {
    value: null,
    expiresAt: 0
};

const automaticPostKeysInProgress = new Set();
const pendingReviewRepository = createPendingReviewRepository(supabase);
const reviewNotifications = createReviewNotifications({
    client,
    repository: pendingReviewRepository,
    channelId: config.moderationChannelId
});

const commands = [
    {
        name: "otevrit-jidlo",
        description: "Otevre Forum post pro recenze jednoho jidla",
        options: [
            { name: "meal_id", description: "ID jidla z data/jidla.json", type: 4, required: true },
            { name: "nazev", description: "Nazev jidla", type: 3, required: true },
            { name: "hodiny", description: "Počet hodin, po kterých se vlákno uzavře", type: 4, required: true, min_value: 1, max_value: 168 }
        ]
    },
    {
        name: "zavrit-jidlo",
        description: "Okamžite uzavre Forum post tohoto jidla",
        options: [
            { name: "meal_id", description: "ID jidla z data/jidla.json", type: 4, required: true }
        ]
    }
];

async function registerCommands() {
    const rest = new REST({ version: "10" }).setToken(config.discordToken);
    await rest.put(
        Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId),
        { body: commands }
    );
}

function normalizePostName(text) {
    return text
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 70);
}

function pragueDateParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Prague",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    }).formatToParts(date);

    const hodnota = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
        year: Number(hodnota.year),
        month: Number(hodnota.month),
        day: Number(hodnota.day),
        hour: Number(hodnota.hour),
        minute: Number(hodnota.minute)
    };
}

function pragueTimestamp(year, month, day, hour, minute) {
    const guess = Date.UTC(year, month - 1, day, hour, minute);
    const parts = pragueDateParts(new Date(guess));
    const representedAsUtc = Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute
    );
    return new Date(guess - (representedAsUtc - guess));
}

function formatMenuDate(parts) {
    return `${String(parts.day).padStart(2, "0")}.${String(parts.month).padStart(2, "0")}.${parts.year}`;
}

async function fetchJson(url, cache) {
    if (cache.value && cache.expiresAt > Date.now()) return cache.value;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Stažení JSON se nezdařilo: ${response.status}`);
    cache.value = await response.json();
    cache.expiresAt = Date.now() + 5 * 60 * 1000;
    return cache.value;
}

function jeModerator(interaction) {
    if (interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) return true;
    if (!config.discordModeratorRoleId) return false;
    return interaction.member.roles?.cache?.has(config.discordModeratorRoleId) || false;
}

async function insertReviewPost(record, insertOptions = {}) {
    let result = await supabase
        .from("review_posts")
        .insert(record, insertOptions)
        .select("id")
        .maybeSingle();

    if (result.error?.code !== "23505") {
        return result;
    }

    const conflictText = `${result.error.message || ""} ${result.error.details || ""}`;
    if (!conflictText.includes("review_posts_pkey")
        && !conflictText.toLowerCase().includes("duplicate key")) {
        return result;
    }

    let nextId = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const maxId = await supabase
            .from("review_posts")
            .select("id")
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (maxId.error) return maxId;
        nextId = (maxId.data?.id || 0) + 1;

        result = await supabase
            .from("review_posts")
            .insert({ ...record, id: nextId }, insertOptions)
            .select("id")
            .maybeSingle();

        if (!result.error || result.error.code !== "23505") return result;
    }

    return result;
}

async function removeStaleReviewPost(row) {
    if (!row?.discord_thread_id || row.discord_thread_id.startsWith("pending:")) {
        await deleteReviewPost(row.id);
        return true;
    }

    try {
        await client.channels.fetch(row.discord_thread_id);
        return false;
    } catch (error) {
        if (error.code !== 10003) throw error;
    }

    await deleteReviewPost(row.id);
    return true;
}

async function deleteReviewPost(id) {
    const { error } = await supabase.from("review_posts").delete().eq("id", id);
    if (error) throw new Error(`Záznam review_posts ${id} se nepodařilo odstranit: ${error.message}`);
}

async function closeThread(thread) {
    await thread.setLocked(true);
    await thread.setArchived(true);
}

async function cleanupAutomaticPost(reservationId, thread) {
    if (thread) {
        try {
            await closeThread(thread);
        } catch (closeError) {
            console.error(`Automatické vlákno ${thread.id} se nepodařilo uzavřít:`, closeError);
            const { error: linkError } = await supabase
                .from("review_posts")
                .update({ discord_thread_id: thread.id })
                .eq("id", reservationId);
            if (linkError) {
                console.error("Odkaz na neuzavřené automatické vlákno se nepodařilo uložit:", linkError);
            }
            return;
        }
    }

    try {
        await deleteReviewPost(reservationId);
    } catch (deleteError) {
        console.error("Rezervaci automatického postu se nepodařilo uklidit:", deleteError);
    }
}

async function reconcileMissingReviewThreads() {
    const { data, error } = await supabase
        .from("review_posts")
        .select("id, discord_thread_id");

    if (error) throw error;

    for (const row of data || []) {
        await removeStaleReviewPost(row);
    }
}

async function createAutomaticReviewPost(mealId, mealName, scheduleDate, variant, closesAt) {
    const postKey = `${scheduleDate}:${variant}`;
    if (automaticPostKeysInProgress.has(postKey)) return;
    automaticPostKeysInProgress.add(postKey);

    let reservationId = null;
    let thread = null;

    try {
        const forum = await client.channels.fetch(config.discordForumId);
        if (!forum || forum.type !== ChannelType.GuildForum) return;

        const existing = await supabase
            .from("review_posts")
            .select("id, discord_thread_id")
            .eq("schedule_date", scheduleDate)
            .eq("meal_variant", variant)
            .maybeSingle();

        if (existing.error) throw existing.error;
        if (existing.data) {
            const removed = await removeStaleReviewPost(existing.data);
            if (!removed) return;
        }

        const reservation = await insertReviewPost({
                meal_id: mealId,
                meal_name: mealName,
                discord_forum_id: forum.id,
                discord_thread_id: `pending:${scheduleDate}:${variant}`,
                closes_at: closesAt.toISOString(),
                automatic: true,
                schedule_date: scheduleDate,
                meal_variant: variant
            }, {
                onConflict: "schedule_date,meal_variant",
                ignoreDuplicates: true
            });

        if (reservation.error) {
            console.error("Rezervaci automatického postu nebylo možné uložit:", reservation.error.message);
            return;
        }
        if (!reservation.data) return;

        reservationId = reservation.data.id;

        const reviewButton = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`review-modal:${mealId}`)
                .setLabel("Napsat recenzi")
                .setStyle(ButtonStyle.Primary)
        );

        const threadName = `${variant.toLowerCase()}-${mealId}-${normalizePostName(mealName)}`.slice(0, 100);
        thread = await forum.threads.create({
            name: threadName,
            autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
            reason: `Automaticke otevreni recenze ${scheduleDate}, ${variant}`,
            message: {
                embeds: [new EmbedBuilder()
                    .setTitle(mealName)
                    .setDescription(`Automatická recenze za ${scheduleDate}. Vyplňte hodnocení tlačítkem níže; moderátor ho schválí před zveřejněním na webu.`)
                    .addFields({ name: "Otevřeno do", value: `<t:${Math.floor(closesAt.getTime() / 1000)}:F>` })],
                components: [reviewButton]
            }
        });

        const { error } = await supabase
            .from("review_posts")
            .update({ discord_thread_id: thread.id })
            .eq("id", reservationId);

        if (error) {
            console.error("Discord vlákno nebylo možné propojit s automatickým postem:", error.message);
            await cleanupAutomaticPost(reservationId, thread);
        }
    } catch (error) {
        if (reservationId) {
            await cleanupAutomaticPost(reservationId, thread);
        }
        console.error("Automatický post se nepodařilo vytvořit:", error);
    } finally {
        automaticPostKeysInProgress.delete(postKey);
    }
}

async function syncAutomaticReviewPosts() {
    if (!config.autoReviewsEnabled) return;

    const nowParts = pragueDateParts();
    const minuteOfDay = nowParts.hour * 60 + nowParts.minute;

    if (minuteOfDay < 11 * 60) return;

    const scheduleDate = formatMenuDate(nowParts);
    const prirazeni = await fetchJson(config.assignmentsUrl, prirazeniCache);
    const polozky = prirazeni.filter(polozka =>
        polozka.datum === scheduleDate
        && ["O1", "O2", "O3"].includes(polozka.variant)
        && Number.isInteger(polozka.meal_id)
    );

    if (!polozky.length) return;

    const nextDate = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1));
    const closesAt = pragueTimestamp(
        nextDate.getUTCFullYear(),
        nextDate.getUTCMonth() + 1,
        nextDate.getUTCDate(),
        9,
        59
    );

    for (const variant of ["O1", "O2", "O3"]) {
        const polozka = polozky.find(item => item.variant === variant);
        if (!polozka) continue;

        await createAutomaticReviewPost(
            polozka.meal_id,
            polozka.nazev,
            scheduleDate,
            variant,
            closesAt
        );
    }
}

async function createReviewPost(interaction) {
    if (!jeModerator(interaction)) {
        await interaction.reply({ content: "Post muze otevrit pouze moderator.", ephemeral: true });
        return;
    }

    const mealId = interaction.options.getInteger("meal_id");
    const mealName = interaction.options.getString("nazev");
    const hours = interaction.options.getInteger("hodiny");
    const forum = await interaction.guild.channels.fetch(config.discordForumId);

    if (!forum || forum.type !== ChannelType.GuildForum) {
        await interaction.reply({ content: "Discord Forum nebylo možné najít.", ephemeral: true });
        return;
    }

    const existing = await supabase
        .from("review_posts")
        .select("id, discord_thread_id")
        .eq("meal_id", mealId)
        .limit(20);

    if (existing.error) {
        console.error("Otevřené posty se nepodařilo načíst:", existing.error);
        await interaction.reply({ content: "Aktivní posty se nepodařilo ověřit. Zkuste to znovu.", ephemeral: true });
        return;
    }

    if (existing.data?.length) {
        for (const row of existing.data) {
            await removeStaleReviewPost(row);
        }

        const active = await supabase
            .from("review_posts")
            .select("discord_thread_id")
            .eq("meal_id", mealId)
            .limit(1)
            .maybeSingle();

        if (active.error) {
            console.error("Aktivní post se nepodařilo ověřit:", active.error);
            await interaction.reply({ content: "Aktivní post se nepodařilo ověřit. Zkuste to znovu.", ephemeral: true });
            return;
        }

        if (active.data) {
            await interaction.reply({
                content: `Jídlo už má otevřený post: <#${active.data.discord_thread_id}>`,
                ephemeral: true
            });
            return;
        }
    }

    const closesAt = new Date(Date.now() + hours * 60 * 60 * 1000);
    const reviewButton = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`review-modal:${mealId}`)
            .setLabel("Napsat recenzi")
            .setStyle(ButtonStyle.Primary)
    );

    const thread = await forum.threads.create({
        name: `${mealId}-${normalizePostName(mealName)}`.slice(0, 100),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
        reason: `Otevření recenzního postu pro jídlo ${mealId}`,
        message: {
            embeds: [new EmbedBuilder()
                .setTitle(mealName)
                .setDescription("Vyplňte krátké hodnocení tlačítkem níže. Recenze se zobrazí na webu až po schválení moderátorem.")
                .addFields({ name: "Otevřeno do", value: `<t:${Math.floor(closesAt.getTime() / 1000)}:F>` })],
            components: [reviewButton]
        }
    });

    const { error } = await insertReviewPost({
        meal_id: mealId,
        meal_name: mealName,
        discord_forum_id: forum.id,
        discord_thread_id: thread.id,
        closes_at: closesAt.toISOString()
    });

    if (error) {
        let closeFailed = false;
        try {
            await closeThread(thread);
        } catch (closeError) {
            closeFailed = true;
            console.error(`Neuložené vlákno ${thread.id} se nepodařilo uzavřít:`, closeError);
        }
        if (error.code === "42501") {
            await interaction.reply({
                content: closeFailed
                    ? "Post se nepodařilo uložit a vlákno se nepodařilo uzavřít. Uzavřete ho prosím ručně a zkontrolujte oprávnění Supabase."
                    : "Post se nepodařilo uložit kvůli oprávněním Supabase. Zkontrolujte service_role a migrace.",
                ephemeral: true
            });
        } else {
            await interaction.reply({
                content: closeFailed
                    ? "Post se nepodařilo uložit a vlákno se nepodařilo uzavřít. Uzavřete ho prosím ručně."
                    : "Post se nepodařilo uložit. Vlákno bylo uzavřeno.",
                ephemeral: true
            });
        }
        return;
    }

    await interaction.reply({
        content: `Forum post pro recenze byl vytvořen: <#${thread.id}>`,
        ephemeral: true
    });
}

async function closeReviewPost(interaction) {
    if (!jeModerator(interaction)) {
        await interaction.reply({ content: "Post může zavřít pouze moderátor.", ephemeral: true });
        return;
    }

    const mealId = interaction.options.getInteger("meal_id");
    const { data, error } = await supabase
        .from("review_posts")
        .select("id, discord_thread_id")
        .eq("meal_id", mealId);

    if (error) {
        console.error("Otevřené posty se nepodařilo načíst:", error);
        await interaction.reply({ content: "Aktivní posty se nepodařilo ověřit. Zkuste to znovu.", ephemeral: true });
        return;
    }

    if (!data?.length) {
        await interaction.reply({ content: "Aktivní post pro toto jídlo nebyl nalezen.", ephemeral: true });
        return;
    }

    for (const post of data) {
        try {
            const thread = await client.channels.fetch(post.discord_thread_id);
            await thread.setLocked(true);
            await thread.setArchived(true);
        } catch (error) {
            if (error.code !== 10003) {
                console.error(`Vlákno ${post.discord_thread_id} se nepodařilo uzavřít:`, error);
                await interaction.reply({
                    content: "Některé vlákno se nepodařilo uzavřít. Záznam zůstal zachován pro další pokus.",
                    ephemeral: true
                });
                return;
            }
        }

        try {
            await deleteReviewPost(post.id);
        } catch (error) {
            console.error(error);
            await interaction.reply({
                content: "Vlákno bylo uzavřeno, ale záznam se nepodařilo odstranit. Zkuste to znovu.",
                ephemeral: true
            });
            return;
        }
    }

    await interaction.reply({ content: "Forum post byl uzavřen.", ephemeral: true });
}

async function openReviewModal(interaction) {
    const mealId = Number(interaction.customId.split(":")[1]);
    const post = await supabase
        .from("review_posts")
        .select("meal_id, meal_name")
        .eq("meal_id", mealId)
        .eq("discord_thread_id", interaction.channelId)
        .gt("closes_at", new Date().toISOString())
        .maybeSingle();

    if (post.error || !post.data) {
        if (post.error) console.error("Otevřený post se nepodařilo ověřit:", post.error);
        await interaction.reply({ content: "Recenzní období už skončilo.", ephemeral: true });
        return;
    }

    const approved = await supabase
        .from("approved_reviews")
        .select("id, rating, comment")
        .eq("meal_id", mealId)
        .eq("discord_user_id", interaction.user.id)
        .maybeSingle();

    if (approved.error) {
        console.error("Schválenou recenzi se nepodařilo načíst:", approved.error);
        await interaction.reply({ content: "Recenzi se nepodařilo připravit. Zkuste to prosím znovu.", ephemeral: true });
        return;
    }

    const modal = new ModalBuilder()
        .setCustomId(`submit-review:${mealId}`)
        .setTitle(approved.data ? "Přepsat starou recenzi" : post.data.meal_name.slice(0, 45));

    const rating = new StringSelectMenuBuilder()
        .setCustomId("rating")
        .setPlaceholder("Vyberte 1 až 5")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            ...[1, 2, 3, 4, 5].map(value => ({
                label: String(value),
                value: String(value),
                default: approved.data?.rating === value
            }))
        );

    const comment = new TextInputBuilder()
        .setCustomId("comment")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(500);
    if (approved.data?.comment) {
        comment.setValue(approved.data.comment);
    }

    modal.addLabelComponents(
        label => label
            .setLabel("Počet hvězdiček")
            .setStringSelectMenuComponent(rating),
        label => label
            .setLabel("Komentář")
            .setTextInputComponent(comment)
    );

    await interaction.showModal(modal);
}

async function submitReview(interaction) {
    await interaction.deferReply({ ephemeral: true });
    const mealId = Number(interaction.customId.split(":")[1]);
    const [ratingText] = interaction.fields.getStringSelectValues("rating");
    const rating = Number(ratingText);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        await interaction.editReply({ content: "Hodnocení musí být celé číslo od 1 do 5." });
        return;
    }

    const post = await supabase
        .from("review_posts")
        .select("meal_id, meal_name")
        .eq("meal_id", mealId)
        .eq("discord_thread_id", interaction.channelId)
        .gt("closes_at", new Date().toISOString())
        .maybeSingle();

    if (post.error || !post.data) {
        if (post.error) console.error("Otevřený post se nepodařilo ověřit:", post.error);
        await interaction.editReply({ content: "Recenzní období už skončilo." });
        return;
    }

    const previous = await supabase
        .from("approved_reviews")
        .select("rating, comment")
        .eq("meal_id", mealId)
        .eq("discord_user_id", interaction.user.id)
        .maybeSingle();

    if (previous.error) {
        console.error("Předchozí recenzi se nepodařilo načíst:", previous.error);
        await interaction.editReply({ content: "Recenzi se nepodařilo připravit. Zkuste to prosím znovu." });
        return;
    }

    const comment = interaction.fields.getTextInputValue("comment").trim();
    const { data, error } = await pendingReviewRepository.upsert({
        meal_id: mealId,
        meal_name: post.data.meal_name,
        discord_user_id: interaction.user.id,
        discord_username: interaction.user.username,
        rating,
        comment,
        status: "pending",
        notification_pending: true,
        updated_at: new Date().toISOString()
    });

    if (error) {
        console.error("Recenzi se nepodařilo uložit:", error);
        await interaction.editReply({ content: "Recenzi se nepodařilo odeslat. Zkuste to prosím znovu." });
        return;
    }

    const review = {
        ...data,
        meal_id: mealId,
        meal_name: post.data.meal_name,
        discord_user_id: interaction.user.id,
        discord_username: interaction.user.username,
        rating,
        comment
    };

    try {
        await reviewNotifications.notify(review, Boolean(previous.data));
        await interaction.editReply({ content: "Recenze byla odeslána moderátorovi ke kontrole." });
    } catch (notificationError) {
        console.error("Upozornění moderátorů se bude opakovat:", notificationError);
        await interaction.editReply("Recenze byla uložena. Upozornění moderátorů se nepodařilo odeslat a bot ho automaticky zopakuje.");
    }
}

async function handleModerationButton(interaction) {
    if (!jeModerator(interaction)) {
        await interaction.reply({ content: "Nemáte oprávnění moderovat recenze.", ephemeral: true });
        return;
    }

    const [action, idText] = interaction.customId.split(":");
    const reviewId = Number(idText);
    if (!["approve-review", "reject-review"].includes(action) || !Number.isSafeInteger(reviewId)) {
        await interaction.reply({ content: "Neplatná akce moderace.", ephemeral: true });
        return;
    }
    const pending = await supabase
        .from("pending_reviews")
        .select("id, meal_id, meal_name, discord_user_id, discord_username, rating, comment")
        .eq("id", reviewId)
        .eq("status", "pending")
        .maybeSingle();

    if (pending.error) {
        console.error("Čekající recenzi se nepodařilo načíst:", pending.error);
        await interaction.reply({ content: "Recenzi se nepodařilo načíst. Zkuste to znovu.", ephemeral: true });
        return;
    }

    if (!pending.data) {
        await interaction.reply({ content: "Recenze už není ve frontě.", ephemeral: true });
        return;
    }

    if (action === "reject-review") {
        const { error } = await supabase
            .from("pending_reviews")
            .update({ status: "rejected", updated_at: new Date().toISOString() })
            .eq("id", reviewId);
        if (error) {
            console.error("Recenzi se nepodařilo zamítnout:", error);
            await interaction.reply({ content: "Zamítnutí se nepodařilo. Zkuste to znovu.", ephemeral: true });
            return;
        }
        await interaction.update({ content: "Recenze byla zamítnuta.", components: [] });
        return;
    }

    const { error } = await supabase.from("approved_reviews").upsert({
        meal_id: pending.data.meal_id,
        meal_name: pending.data.meal_name,
        discord_user_id: pending.data.discord_user_id,
        discord_username: pending.data.discord_username,
        rating: pending.data.rating,
        comment: pending.data.comment,
        approved_at: new Date().toISOString()
    }, { onConflict: "meal_id,discord_user_id" });

    if (error) {
        await interaction.reply({ content: `Schválení se nepovedlo: ${error.message}`, ephemeral: true });
        return;
    }

    const { error: deleteError } = await supabase
        .from("pending_reviews")
        .delete()
        .eq("id", reviewId);
    if (deleteError) {
        console.error("Schválená recenze byla uložena, ale čekající záznam se nepodařilo odstranit:", deleteError);
        await interaction.update({
            content: "Recenze byla schválena. Úklid čekajícího záznamu se nepodařil a bude vyžadovat kontrolu.",
            components: []
        });
        return;
    }
    await interaction.update({ content: "Recenze byla schválena a případná stará recenze tohoto uživatele byla přepsána.", components: [] });
}

async function closeExpiredPosts() {
    const { data, error } = await supabase
        .from("review_posts")
        .select("id, discord_thread_id")
        .lt("closes_at", new Date().toISOString());

    if (error) throw error;

    for (const row of data || []) {
        if (row.discord_thread_id.startsWith("pending:")) {
            await deleteReviewPost(row.id);
            continue;
        }

        try {
            const thread = await client.channels.fetch(row.discord_thread_id);
            await thread.setLocked(true);
            await thread.setArchived(true);
        } catch (error) {
            if (error.code !== 10003) {
                console.error(`Expirované vlákno ${row.discord_thread_id} se nepodařilo uzavřít; záznam zůstává:`, error);
                continue;
            }
        }

        await deleteReviewPost(row.id);
    }
}

client.once("clientReady", async () => {
    try {
        await registerCommands();
        await reconcileMissingReviewThreads();
        startReviewScheduler({
            closeExpiredPosts,
            syncAutomaticReviewPosts,
            retryDueNotifications: reviewNotifications.retryDueNotifications
        });
        console.log(`Bot běží jako ${client.user.tag}`);
    } catch (error) {
        console.error("Bot se nepodařilo inicializovat:", error);
        client.destroy();
        process.exitCode = 1;
    }
});

async function reportInteractionFailure(interaction, error, message) {
    console.error("Discord interakce se nezdařila:", error);

    try {
        if (interaction.deferred) {
            await interaction.editReply({ content: message });
        } else if (interaction.replied) {
            await interaction.followUp({ content: message, ephemeral: true });
        } else {
            await interaction.reply({ content: message, ephemeral: true });
        }
    } catch (replyError) {
        console.error("Chybovou odpověď se nepodařilo doručit:", replyError);
    }
}

client.on("interactionCreate", async interaction => {
    if (interaction.isChatInputCommand()) {
        try {
            if (interaction.commandName === "otevrit-jidlo") {
                await createReviewPost(interaction);
            } else if (interaction.commandName === "zavrit-jidlo") {
                await closeReviewPost(interaction);
            }
        } catch (error) {
            await reportInteractionFailure(interaction, error, "Operaci se nepodařilo provést. Zkuste to znovu.");
        }
        return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("review-modal:")) {
        try {
            await openReviewModal(interaction);
        } catch (error) {
            await reportInteractionFailure(interaction, error, "Formulář recenze se nepodařilo otevřít.");
        }
        return;
    }

    if (interaction.isButton()) {
        try {
            await handleModerationButton(interaction);
        } catch (error) {
            await reportInteractionFailure(interaction, error, "Moderaci se nepodařilo dokončit.");
        }
        return;
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("submit-review:")) {
        try {
            await submitReview(interaction);
        } catch (error) {
            await reportInteractionFailure(interaction, error, "Recenzi se nepodařilo odeslat.");
        }
    }
});

client.login(config.discordToken).catch(error => {
    console.error("Discord bot se nepodařilo přihlásit:", error);
    process.exitCode = 1;
});
