import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} from "discord.js";

function buildModerationPayload(review, isUpdate) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`approve-review:${review.id}`)
            .setLabel("Schválit")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`reject-review:${review.id}`)
            .setLabel("Zamítnout")
            .setStyle(ButtonStyle.Danger)
    );

    return {
        embeds: [new EmbedBuilder()
            .setTitle(`${isUpdate ? "Přepracovaná" : "Nová"} recenze: ${review.meal_name}`.slice(0, 256))
            .addFields(
                {
                    name: "Uživatel",
                    value: `${review.discord_username} (${review.discord_user_id})`,
                    inline: true
                },
                { name: "Hodnocení", value: `${review.rating}/5`, inline: true },
                { name: "Komentář", value: review.comment || "Bez komentáře" }
            )],
        components: [row],
        allowedMentions: { parse: [] }
    };
}

export function createReviewNotifications({ client, repository, channelId }) {
    let processing = false;
    const notificationsInFlight = new Map();

    async function send(review, isUpdate = false) {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isTextBased() || !channel.messages) {
            throw new Error("Moderátorský kanál není dostupný nebo nepodporuje zprávy.");
        }

        const payload = buildModerationPayload(review, isUpdate);
        let message;

        if (review.moderation_message_id) {
            try {
                message = await channel.messages.fetch(review.moderation_message_id);
            } catch (error) {
                if (error.code !== 10008 && error.code !== 10003) throw error;
            }
        }

        if (message) {
            await message.edit(payload);
        } else {
            message = await channel.send(payload);
        }

        const { data, error } = await repository.markNotificationSent(review.id, message.id);
        if (error) {
            throw new Error(`Upozornění bylo odesláno, ale jeho stav se nepodařilo uložit: ${error.message}`);
        }
        if (!data) {
            throw new Error("Upozornění bylo odesláno, ale čekající recenze již není ve frontě.");
        }
    }

    async function deliver(review, isUpdate) {
        try {
            await send(review, isUpdate);
            return true;
        } catch (error) {
            const attempts = (review.notification_attempts || 0) + 1;
            const retryDelaySeconds = Math.min(60 * (2 ** Math.min(attempts - 1, 6)), 3600);
            const nextAttemptAt = new Date(Date.now() + retryDelaySeconds * 1000).toISOString();
            const { error: retryError } = await repository.scheduleNotificationRetry(
                review.id,
                attempts,
                nextAttemptAt,
                error.message || String(error)
            );

            if (retryError) {
                console.error("Stav opakování upozornění se nepodařilo uložit:", retryError);
            }
            throw error;
        }
    }

    async function notify(review, isUpdate = false) {
        const existing = notificationsInFlight.get(review.id);
        if (existing) return existing;

        const pending = deliver(review, isUpdate);
        notificationsInFlight.set(review.id, pending);
        try {
            return await pending;
        } finally {
            notificationsInFlight.delete(review.id);
        }
    }

    async function retryDueNotifications() {
        if (processing) return;
        processing = true;

        try {
            const { data, error } = await repository.listDueNotifications(new Date().toISOString());
            if (error) throw error;

            for (const review of data || []) {
                try {
                    await notify(review);
                } catch (error) {
                    console.error(`Upozornění recenze ${review.id} se bude opakovat:`, error);
                }
            }
        } finally {
            processing = false;
        }
    }

    return { notify, retryDueNotifications };
}
