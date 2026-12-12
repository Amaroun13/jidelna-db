export function createPendingReviewRepository(supabase) {
    return {
        upsert(review) {
            return supabase
                .from("pending_reviews")
                .upsert(review, { onConflict: "meal_id,discord_user_id" })
                .select("id, moderation_message_id, notification_attempts")
                .single();
        },

        listDueNotifications(now, limit = 20) {
            return supabase
                .from("pending_reviews")
                .select("id, meal_id, meal_name, discord_user_id, discord_username, rating, comment, moderation_message_id, notification_attempts")
                .eq("status", "pending")
                .eq("notification_pending", true)
                .lte("notification_next_attempt_at", now)
                .order("notification_next_attempt_at", { ascending: true })
                .limit(limit);
        },

        markNotificationSent(reviewId, messageId) {
            return supabase
                .from("pending_reviews")
                .update({
                    moderation_message_id: messageId,
                    notification_pending: false,
                    notification_attempts: 0,
                    notification_last_error: null
                })
                .eq("id", reviewId)
                .eq("status", "pending")
                .select("id")
                .maybeSingle();
        },

        scheduleNotificationRetry(reviewId, attempts, nextAttemptAt, errorMessage) {
            return supabase
                .from("pending_reviews")
                .update({
                    moderation_message_id: null,
                    notification_pending: true,
                    notification_attempts: attempts,
                    notification_next_attempt_at: nextAttemptAt,
                    notification_last_error: errorMessage.slice(0, 500)
                })
                .eq("id", reviewId)
                .eq("status", "pending")
                .select("id")
                .maybeSingle();
        }
    };
}
