# Instagram and Facebook

Optional. Sharing from the phone works without any of this, and with `META_INTEGRATION_ENABLED` unset no Meta function or secret is deployed.

## What it can do

| Action by a person who linked their account | Result |
| --- | --- |
| Sends a message with a link, shares a post in a message, or writes `SAVE <title>` | Saved, with a reply |
| Comments `SAVE` or `WATCHMARKS` on a post of the Watchmarks account | That post is saved |
| Mentions the Watchmarks account on another public post | Saved when Meta says which post it was; otherwise a reply asks for the link when Meta allows one |

## What Meta does not allow

- Reading comments on accounts that are not connected to the app. A `SAVE` comment on somebody else's Reel is invisible to Watchmarks unless it mentions the Watchmarks account.
- Reading a person's saved posts or saved collections. No official interface was found. People can import their own data download at `/import?from=social`.
- Private posts, and Story mentions.
- Writing first. A reply to a comment is possible once, within 7 days. Other messages are only possible within 24 hours after the person wrote.

Watchmarks never asks for a social password and does not scrape.

## Permissions

- Instagram: `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`
- Facebook Page: `pages_show_list`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_messaging`

For people outside the app's own roles, expect App Review with Advanced Access and business verification. Meta's pages differ on this: the setup page asks for Advanced Access for comment webhooks, while the mentions page says Standard Access is enough for accounts you own. Check the App Dashboard before relying on either.

## Set it up

1. Make the Watchmarks Instagram account a professional account and keep it public.
2. Create a Meta app with the Instagram and Messenger products.
3. In `functions/.env.watch-wonders` set `META_INTEGRATION_ENABLED=true`, `INSTAGRAM_APP_ID`, `META_APP_ID`, `META_PAGE_ID` and `SOCIAL_OAUTH_REDIRECT_URI` (the address of `socialOAuthCallback`). `SOCIAL_SAVE_COMMANDS` is optional, for example `SAVE,KEEP`.
4. Set the secrets with `firebase functions:secrets:set`: `META_APP_SECRET`, `INSTAGRAM_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` (any long random text) and `SOCIAL_TOKEN_KEY` (`openssl rand -base64 32`).
5. Deploy the functions, then add the address of `metaWebhook` and the verify token in the Meta dashboard. Subscribe to `messages`, `comments` and `mentions`, and for the Page to `messages`, `feed` and `mention`.
6. Sign in to Watchmarks as an admin and choose Set up under Settings > Instagram and Facebook.

## Not yet proven with real Meta traffic

The tests use events built from Meta's documentation. Before relying on it, check with the real account: that a commenter has the same id as when they send a message (linking depends on it), what Facebook's `feed` and `mention` events contain, and a current data-download file.
