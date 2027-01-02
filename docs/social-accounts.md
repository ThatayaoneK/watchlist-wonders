# Saving through Instagram, TikTok and Facebook

Optional. Sharing from the phone works without any of this. A platform is off until its keys are added, and then nothing of it is deployed.

## What it can do

First a person connects their own account once: Settings > Save from your socials > Connect shows a one-time code, and they send it to the Watchmarks account. That proves both accounts are theirs. No password is involved.

| What the person does | Instagram | TikTok | Facebook Page |
| --- | --- | --- | --- |
| Shares a post to the Watchmarks account in a message | Saved, with a reply | Saved, with a reply | Saved, with a reply |
| Sends a link, a screenshot, or `SAVE <title>` | Saved | Saved | Saved |
| Mentions the account in a comment on somebody else's public post | Probably not possible, see below | Not possible | Saved when Facebook says who wrote it and which post it was |
| Comments `SAVE` or `WATCHMARKS` on a post of the Watchmarks account | Saved | Not possible | Saved |

When the caption does not name the title, the picture or video of the post is shown to Gemini, checked against TMDB, and not kept.

## What the platforms do not allow

- **Comments on other people's posts.** Instagram only tells us about a comment there when it mentions the Watchmarks account and the post is public. Its documented event then holds the number of the comment and of the post, but not who wrote it, so we cannot know whose library it belongs to. The code asks Instagram for the writer and saves only when it gets an answer. TikTok sends no event at all. It has a Mentions API for approved business apps, but other companies that use it say a mention shows up 24 to 48 hours late. It is not built, because TikTok's own pages for it could not be read when this was written.
- **Which post it was.** For a mention on somebody else's post, Instagram's documented fields are the caption, the user name and sometimes the picture, not the link. The item is then saved without its source link.
- **TikTok captions.** TikTok gives a link without a caption. The caption and cover are read from the public embed page, as in `capture-pipeline.md`. When neither names the title, a screenshot in the same chat is recognised.
- **Saved posts and collections.** No official interface was found. People can import their own data download at `/import?from=social`.
- Private posts, and Story mentions.
- **Writing first.** Instagram allows one reply to a comment within 7 days, and messages within 24 hours after the person wrote. TikTok allows messages within 48 hours.
- **TikTok accounts from the EEA, Switzerland or the UK** cannot use the message interface. A company that serves US accounts needs a second review.

Watchmarks never asks for a social password. It does not scrape, with one exception the owner allowed: the caption and cover on TikTok's public embed page.

## Set up Instagram

1. Make an Instagram account for Watchmarks, switch it to a professional account and keep it public.
2. At developers.facebook.com make a business portfolio, then an app that belongs to it, with the use case "Manage messaging & content on Instagram" and "API setup with Unified login". New apps can no longer use the older Instagram Login. There, create a login configuration with the permissions `instagram_basic`, `instagram_manage_messages` and `instagram_manage_comments`, and the longest token lifetime offered.
3. Add these repository secrets: `META_APP_ID` and `META_APP_SECRET` (from the app's basic settings), `META_INSTAGRAM_CONFIG_ID` (the number of that login configuration), `META_WEBHOOK_VERIFY_TOKEN` (any long random text) and `ADMIN_EMAIL` (the Watchmarks login that may connect the account).
4. Put the backend live with the pull request label `deploy-backend`.
5. In the Meta dashboard:
   - redirect address: `https://watchmarks-backend.vercel.app/socialOAuthCallback`
   - webhook address: `https://watchmarks-backend.vercel.app/metaWebhook`, with the same verify token, and the fields `messages`, `comments` and `mentions`
   - privacy policy: `https://watch-wonders.web.app/privacy`, data deletion: `https://watch-wonders.web.app/privacy#delete`
   - publish the app (Live), because Meta sends no webhooks otherwise
6. Sign out of Watchmarks and in again, then Settings > Save from your socials > Set up. When the sign-in ends, Set up appears again.

Until Meta approves the app, it works only for people who have a role in the Meta app, such as testers. For everyone else it needs App Review with Advanced Access and business verification, for `instagram_basic`, `instagram_manage_messages` and `instagram_manage_comments`. Meta's setup page also asks for Advanced Access for comment events, so expect messages to work before comments do.

## Set up TikTok

1. Make a TikTok account for Watchmarks, switch it to a business account, and allow messages from everyone.
2. Register as a developer at business-api.tiktok.com, create an app with the TikTok Accounts permission, and apply for the Business Messaging API. TikTok reviews this.
3. After approval, set the redirect address `https://watchmarks-backend.vercel.app/socialOAuthCallback`, and add the repository secrets `TIKTOK_APP_ID` and `TIKTOK_APP_SECRET`.
4. Put the backend live and choose Set up next to TikTok. The message webhook is registered automatically.

## Facebook Page, or running on Firebase

The Vercel workflow does not pass on Facebook keys. On Firebase, set in `functions/.env.watch-wonders`: `META_INTEGRATION_ENABLED=true`, `META_APP_ID`, `META_INSTAGRAM_CONFIG_ID` for Instagram, `META_PAGE_ID` for a Page, `TIKTOK_INTEGRATION_ENABLED=true` and `TIKTOK_APP_ID` for TikTok, and `SOCIAL_OAUTH_REDIRECT_URI`. `SOCIAL_SAVE_COMMANDS` is optional, for example `SAVE,KEEP`. Set the secrets with `firebase functions:secrets:set`: `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `TIKTOK_APP_SECRET` and `SOCIAL_TOKEN_KEY` (`openssl rand -base64 32`).

Page permissions: `pages_show_list`, `pages_manage_metadata`, `pages_read_engagement`, `pages_read_user_content`, `pages_messaging`. Page webhook fields: `messages`, `feed`, `mention`.

## Not yet proven with real traffic

The tests use events built from Meta's documentation and, for TikTok, from the open source of Chatwoot, which runs this interface. Before relying on it, check with the real accounts:

- that a commenter on Instagram has the same number as when they send a message, because the connection depends on it
- whether Instagram ever says who wrote a mention on somebody else's post
- the address TikTok gives for a shared video
- what Facebook's `feed` and `mention` events contain
