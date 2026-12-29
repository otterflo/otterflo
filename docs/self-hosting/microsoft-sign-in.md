# Sign in with Microsoft

A **Microsoft** button (**Continue with Microsoft** where Google is off) shows on the sign-in and sign-up pages, the desktop app's sign-in and the agents' consent page once the API has `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`. People sign in with a work, school or personal Microsoft account, and connect or disconnect Microsoft in Settings › Account. Otterflo asks Microsoft only who the person is: `openid`, `profile`, `email` and `User.Read`. No mail, files or offline access.

## Register the app in Microsoft Entra

In the [Microsoft Entra admin center](https://entra.microsoft.com), **App registrations › New registration**:

1. **Name:** your server's name, such as "Otterflo". People see it on Microsoft's sign-in and consent pages.
2. **Supported account types:** *Accounts in any organizational directory and personal Microsoft accounts* for `MICROSOFT_TENANT_ID=common` (the default). Pick *Accounts in this organizational directory only* to let one company in, and set `MICROSOFT_TENANT_ID` to its tenant id; *any organizational directory* only goes with `organizations`, *personal accounts only* with `consumers`.
3. **Redirect URI:** platform **Web**, `<API_PUBLIC_URL>/api/auth/callback/microsoft`, such as `https://api.acme.example/api/auth/callback/microsoft`. Entra takes plain `http` for `localhost` only (`http://localhost:4302/api/auth/callback/microsoft` for a local API).
4. **Certificates & secrets › New client secret.** Copy its **Value** (not its ID) into `MICROSOFT_CLIENT_SECRET`, and the app's **Application (client) ID** into `MICROSOFT_CLIENT_ID`. A client secret expires (at most 24 months): note the date, add a new secret before then, swap it into the API's settings and restart, then delete the old one. An expired secret stops Microsoft sign-in until it's replaced.
5. **Token configuration › Add optional claim › ID:** `email`, `xms_edov` and `verified_primary_email`. Entra may offer to turn on the Microsoft Graph `email` permission with them: say yes.
6. **API permissions:** Microsoft Graph, delegated: `openid`, `profile`, `email` and `User.Read`. Nothing else, and no admin consent is needed for these.

Then restart the API. `GET /v1/auth/providers` answers `"microsoft": true`.

## Why the optional claims matter

Microsoft's `email` claim is whatever the person's directory says. An admin of any tenant can create a user with someone else's address, so a matching email alone proves nothing (the "nOAuth" pattern). Otterflo counts a Microsoft email as proven only when:

- the ID token's `xms_edov` is true: the address's domain is verified by the person's own tenant, or the account is a personal one; or
- the account is a personal Microsoft account (tenant `9188040d-6c67-4c5b-b112-36a304b66dad`) and the email is its `verified_primary_email`.

A proven email signs in to, or links to, the Otterflo account with that address. An unproven one never does: an existing account asks for an email code first, then the person connects Microsoft in Settings › Account; a new account is made unconfirmed and gets in only after an email code. Accounts are keyed on Microsoft's tenant and object ids (`tid`, `oid`), never the email. Without the optional claims nothing is proven, so everyone takes the email-code step: sign-in still works, just with that extra step.

## Publisher verification

Microsoft marks an app without a verified publisher as **unverified** on its consent page, and by default people can't consent to a multitenant app registered since November 2020 without one: their tenant admin has to approve it before anyone there can sign in. Verify the publisher (**Branding & properties › Publisher domain**, then **Publisher verification** with a Microsoft Partner Network ID) for a server people from other companies sign in to. A single-tenant registration for your own company doesn't need it.
