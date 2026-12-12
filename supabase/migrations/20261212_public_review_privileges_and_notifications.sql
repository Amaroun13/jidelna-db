revoke all on table public.approved_reviews from public, anon, authenticated;

grant select (id, meal_id, rating, comment, discord_username, approved_at)
    on table public.approved_reviews
    to anon, authenticated;

create index if not exists review_posts_meal_id_idx
    on public.review_posts (meal_id);

create index if not exists review_posts_closes_at_idx
    on public.review_posts (closes_at);

create index if not exists approved_reviews_meal_date_idx
    on public.approved_reviews (meal_id, approved_at desc, id desc);

create index if not exists approved_reviews_meal_rating_desc_idx
    on public.approved_reviews (meal_id, rating desc, approved_at desc, id desc);

create index if not exists approved_reviews_meal_rating_asc_idx
    on public.approved_reviews (meal_id, rating asc, approved_at desc, id desc);

alter table public.pending_reviews
    add column if not exists moderation_message_id text,
    add column if not exists notification_pending boolean not null default false,
    add column if not exists notification_attempts integer not null default 0,
    add column if not exists notification_next_attempt_at timestamptz not null default now(),
    add column if not exists notification_last_error text;

create index if not exists pending_reviews_notification_due_idx
    on public.pending_reviews (notification_next_attempt_at)
    where status = 'pending' and notification_pending;

notify pgrst, 'reload schema';
