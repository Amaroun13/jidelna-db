import assert from "node:assert/strict";
import test from "node:test";
import { createReviewNotifications } from "../src/reviewNotifications.js";

const review = {
    id: 42,
    meal_id: 7,
    meal_name: "Testovací jídlo",
    discord_user_id: "123456789",
    discord_username: "tester",
    rating: 4,
    comment: "Dobré",
    notification_attempts: 0,
    moderation_message_id: null
};

test("notification stores the moderation message ID after delivery", async () => {
    let sentPayload;
    let markedSent;
    const channel = {
        isTextBased: () => true,
        messages: { fetch: async () => { throw Object.assign(new Error("not found"), { code: 10008 }); } },
        send: async payload => {
            sentPayload = payload;
            return { id: "987654321" };
        }
    };
    const notifier = createReviewNotifications({
        client: { channels: { fetch: async () => channel } },
        channelId: "123",
        repository: {
            markNotificationSent: async (id, messageId) => {
                markedSent = { id, messageId };
                return { data: { id }, error: null };
            },
            scheduleNotificationRetry: async () => ({ error: null })
        }
    });

    await notifier.notify(review);

    assert.deepEqual(markedSent, { id: 42, messageId: "987654321" });
    assert.equal(sentPayload.embeds[0].data.fields[1].value, "4/5");
    assert.deepEqual(sentPayload.allowedMentions, { parse: [] });
});

test("notification failure schedules a retry and propagates the failure", async () => {
    let scheduledRetry;
    const notifier = createReviewNotifications({
        client: { channels: { fetch: async () => { throw new Error("temporary Discord outage"); } } },
        channelId: "123",
        repository: {
            markNotificationSent: async () => ({ data: null, error: null }),
            scheduleNotificationRetry: async (...args) => {
                scheduledRetry = args;
                return { error: null };
            }
        }
    });

    await assert.rejects(notifier.notify(review), /temporary Discord outage/);

    assert.equal(scheduledRetry[0], 42);
    assert.equal(scheduledRetry[1], 1);
    assert.equal(scheduledRetry[3], "temporary Discord outage");
    assert.ok(Date.parse(scheduledRetry[2]) > Date.now());
});

test("concurrent notification attempts for the same review send one message", async () => {
    let sendCount = 0;
    let finishSend;
    const channel = {
        isTextBased: () => true,
        messages: { fetch: async () => { throw Object.assign(new Error("not found"), { code: 10008 }); } },
        send: async () => {
            sendCount += 1;
            await new Promise(resolve => { finishSend = resolve; });
            return { id: "987654321" };
        }
    };
    const notifier = createReviewNotifications({
        client: { channels: { fetch: async () => channel } },
        channelId: "123",
        repository: {
            markNotificationSent: async id => ({ data: { id }, error: null }),
            scheduleNotificationRetry: async () => ({ error: null })
        }
    });

    const first = notifier.notify(review);
    await new Promise(resolve => setImmediate(resolve));
    const second = notifier.notify(review);
    finishSend();

    await Promise.all([first, second]);
    assert.equal(sendCount, 1);
});
