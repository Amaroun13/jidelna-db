function schedule(name, task, interval = 60 * 1000) {
    let running = false;

    const run = async () => {
        if (running) return;
        running = true;
        try {
            await task();
        } catch (error) {
            console.error(`${name} se nepodařilo spustit:`, error);
        } finally {
            running = false;
        }
    };

    void run();
    return setInterval(run, interval);
}

export function startReviewScheduler({ closeExpiredPosts, syncAutomaticReviewPosts, retryDueNotifications }) {
    const timers = [
        schedule("Uzavření expirovaných postů", closeExpiredPosts),
        schedule("Automatická synchronizace recenzí", syncAutomaticReviewPosts),
        schedule("Opakování upozornění moderátorům", retryDueNotifications)
    ];

    return () => timers.forEach(clearInterval);
}
