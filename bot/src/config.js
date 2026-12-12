import "dotenv/config";
import { Client, GatewayIntentBits } from "discord.js";
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";

const requiredEnvironment = [
    "DISCORD_TOKEN",
    "DISCORD_CLIENT_ID",
    "DISCORD_GUILD_ID",
    "DISCORD_FORUM_ID",
    "DISCORD_MODERATION_CHANNEL_ID",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY"
];

for (const name of requiredEnvironment) {
    if (!process.env[name]) {
        throw new Error(`Chybi promenna prostredi: ${name}`);
    }
}

for (const name of [
    "DISCORD_CLIENT_ID",
    "DISCORD_GUILD_ID",
    "DISCORD_FORUM_ID",
    "DISCORD_MODERATION_CHANNEL_ID"
]) {
    if (!/^\d+$/.test(process.env[name])) {
        throw new Error(`${name} musi obsahovat pouze ciselne Discord ID.`);
    }
}

if (process.env.DISCORD_MODERATOR_ROLE_ID
    && !/^\d+$/.test(process.env.DISCORD_MODERATOR_ROLE_ID)) {
    throw new Error("DISCORD_MODERATOR_ROLE_ID musi obsahovat pouze ciselne Discord ID.");
}

const supabaseUrl = process.env.SUPABASE_URL
    .replace(/\/rest\/v1\/?$/, "")
    .replace(/\/+$/, "");

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
    throw new Error("SUPABASE_URL musi obsahovat zakladni URL projektu, napr. https://projekt.supabase.co.");
}

export const config = Object.freeze({
    discordToken: process.env.DISCORD_TOKEN,
    discordClientId: process.env.DISCORD_CLIENT_ID,
    discordGuildId: process.env.DISCORD_GUILD_ID,
    discordForumId: process.env.DISCORD_FORUM_ID,
    discordModeratorRoleId: process.env.DISCORD_MODERATOR_ROLE_ID,
    moderationChannelId: process.env.DISCORD_MODERATION_CHANNEL_ID,
    supabaseUrl,
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    assignmentsUrl: process.env.PRIRAZENI_URL
        || "https://raw.githubusercontent.com/Amaroun13/jidelna-db/main/data/prirazeni-jidel.json",
    autoReviewsEnabled: process.env.AUTO_REVIEWS_ENABLED === "true"
});

export const client = new Client({
    intents: [GatewayIntentBits.Guilds]
});

export const supabase = createClient(
    config.supabaseUrl,
    config.supabaseServiceRoleKey,
    {
        auth: { persistSession: false },
        realtime: { transport: WebSocket }
    }
);
