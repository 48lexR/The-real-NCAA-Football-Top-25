'use strict';

// A small client for GoToSocial's Mastodon-compatible API, used over the
// internal Docker network (the proxy doesn't expose GoToSocial's /api/).
//
// GoToSocial has no command for issuing access tokens, so login() goes
// through the same OAuth steps a person would in a browser: register an
// app, sign in with the account's email and password, approve the app, and
// trade the code for a token. The token is cached on disk, so this happens
// once rather than on every start.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const OOB = 'urn:ietf:wg:oauth:2.0:oob';
const SCOPES = 'read write';

class GoToSocial {
  constructor({ baseUrl, email, password, token, tokenFile }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.email = email;
    this.password = password;
    this.token = token || null;
    this.fixedToken = Boolean(token);
    this.tokenFile = tokenFile;
  }

  // --- authentication --------------------------------------------------------

  // Makes sure this.token works: the given or cached one if it's still
  // valid, otherwise a new one from login().
  async authenticate() {
    if (!this.token && this.tokenFile) {
      try {
        this.token = JSON.parse(await fs.readFile(this.tokenFile, 'utf8')).access_token;
      } catch { /* no cached token yet */ }
    }
    if (this.token) {
      try {
        return await this.api('GET', '/api/v1/accounts/verify_credentials');
      } catch (err) {
        if (err.status !== 401 || this.fixedToken) throw err;
        console.log('Cached token was rejected; signing in again');
      }
    }
    if (!this.email || !this.password) {
      throw new Error('No working token, and MASTODON_BOT_EMAIL / MASTODON_BOT_PASSWORD are not set');
    }
    this.token = await this.login();
    if (this.tokenFile) {
      await fs.mkdir(path.dirname(this.tokenFile), { recursive: true });
      await fs.writeFile(this.tokenFile, JSON.stringify({ access_token: this.token }), { mode: 0o600 });
    }
    return this.api('GET', '/api/v1/accounts/verify_credentials');
  }

  async login() {
    const app = await this.api('POST', '/api/v1/apps', {
      client_name: 'Real NCAA Top 10 bot',
      redirect_uris: OOB,
      scopes: SCOPES,
      website: process.env.SITE_URL || undefined,
    }, { auth: false });

    const cookies = new Map();
    const authorize = `/oauth/authorize?${new URLSearchParams({
      client_id: app.client_id, redirect_uri: OOB, response_type: 'code', scope: SCOPES,
    })}`;

    // Start the authorization; GoToSocial remembers it in the session and
    // sends us to the sign-in form.
    await this.browse('GET', authorize, cookies);

    const signIn = await this.browse('POST', '/auth/sign_in', cookies, {
      username: this.email, password: this.password,
    });
    if (signIn.status !== 302 && signIn.status !== 303) {
      throw new Error(`Signing in as ${this.email} failed (HTTP ${signIn.status}); check MASTODON_BOT_EMAIL and MASTODON_BOT_PASSWORD`);
    }

    // Back at the authorization page; approve it. The out-of-band redirect
    // carries the code: /oauth/oob?code=...
    await this.browse('GET', authorize, cookies);
    const approved = await this.browse('POST', '/oauth/authorize', cookies, {});
    const location = approved.headers.get('location') || '';
    const code = new URL(location, this.baseUrl).searchParams.get('code');
    if (!code) throw new Error(`Approving the bot's app failed (HTTP ${approved.status})`);

    const token = await this.api('POST', '/oauth/token', {
      grant_type: 'authorization_code',
      client_id: app.client_id,
      client_secret: app.client_secret,
      redirect_uri: OOB,
      code,
    }, { auth: false });
    console.log('Signed in to GoToSocial and stored a new access token');
    return token.access_token;
  }

  // A form request that keeps cookies and doesn't follow redirects, like a
  // browser stepping through the sign-in pages.
  async browse(method, urlPath, cookies, form) {
    const headers = {};
    if (cookies.size) headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await fetch(this.baseUrl + urlPath, {
      method, headers, redirect: 'manual',
      body: form ? new URLSearchParams(form) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    await res.arrayBuffer(); // drain
    return res;
  }

  // --- API -------------------------------------------------------------------

  async api(method, urlPath, body, { auth = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(this.baseUrl + urlPath, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`${method} ${urlPath}: HTTP ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  }

  // Marks the account as a bot, unlocks it (so follows are accepted
  // without a request; GoToSocial locks new accounts), and points its
  // profile at the site.
  updateProfile({ displayName, note, siteUrl }) {
    return this.api('PATCH', '/api/v1/accounts/update_credentials', {
      bot: true,
      locked: false,
      display_name: displayName,
      note,
      fields_attributes: { 0: { name: 'Website', value: siteUrl } },
    });
  }

  // Sets the account's avatar from an image file, unless that same file
  // was the last one uploaded (its hash is kept next to the token), so a
  // restart doesn't send every follower's server a new picture.
  async setAvatar(file) {
    const image = await fs.readFile(file);
    const hash = crypto.createHash('sha256').update(image).digest('hex');
    const hashFile = this.tokenFile && path.join(path.dirname(this.tokenFile), 'avatar.sha256');
    if (hashFile) {
      try {
        if ((await fs.readFile(hashFile, 'utf8')).trim() === hash) return false;
      } catch { /* never uploaded */ }
    }
    const form = new FormData();
    form.append('avatar', new Blob([image], { type: 'image/png' }), path.basename(file));
    form.append('avatar_description', 'A football with the number 25 over it');
    const res = await fetch(`${this.baseUrl}/api/v1/accounts/update_credentials`, {
      method: 'PATCH',
      headers: { Accept: 'application/json', Authorization: `Bearer ${this.token}` },
      body: form,
    });
    if (!res.ok) {
      const err = new Error(`Uploading the avatar: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    await res.arrayBuffer();
    if (hashFile) await fs.writeFile(hashFile, hash + '\n');
    return true;
  }

  // Approves follow requests that came in while the account was locked.
  // Returns how many were approved.
  async acceptFollowRequests() {
    let accepted = 0;
    for (;;) {
      const requests = await this.api('GET', '/api/v1/follow_requests?limit=80');
      if (!requests?.length) return accepted;
      for (const account of requests) {
        await this.api('POST', `/api/v1/follow_requests/${account.id}/authorize`);
        accepted++;
      }
    }
  }

  post(status) {
    return this.api('POST', '/api/v1/statuses', { status, visibility: 'public', language: 'en' });
  }
}

module.exports = { GoToSocial };
