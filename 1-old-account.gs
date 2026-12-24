/**
 * GOOGLE DRIVE OWNERSHIP TRANSFER: SCRIPT 1 of 2 (OLD ACCOUNT)
 *
 * Run this while signed in to the account that owns the files NOW.
 * It offers ownership of those files to your new account. Nothing changes
 * owner until you run Script 2 in the new account.
 *
 *   1. Fill in the two email addresses below.
 *   2. In the left sidebar: Services (+) > Drive API > Add.
 *   3. Save, choose "start" in the toolbar, and click Run.
 *
 * Optional functions you can pick in the toolbar instead of "start":
 *   preview         count your files and their total size (changes nothing)
 *   testWith5Files  offer only 5 files, to try the process first
 *   checkProgress   show how many files are offered and how many are left
 *   stop            stop the background work
 *   undoOffers      withdraw every offer the new account hasn't accepted yet
 */

// ───────────── FILL THIS IN (use the same two lines in both scripts) ─────────────
const OLD_ACCOUNT = 'PASTE_OLD_EMAIL_HERE';   // owns the files now
const NEW_ACCOUNT = 'PASTE_NEW_EMAIL_HERE';   // will own the files

// ───────────── OPTIONAL ─────────────
const GOOGLE_FILES_ONLY = false;   // true = only folders, Docs, Sheets, Slides, etc. (skips PDFs, photos, videos...)

// ───────────── NOTHING TO EDIT BELOW THIS LINE ─────────────

function start() { begin_('offer', 0); }

function testWith5Files() { begin_('offer', 5); }

function undoOffers() { begin_('undo', 0); }

/** Counts what would be offered. Changes nothing. */
function preview() {
  checkSetup_();
  const byType = {};
  let count = 0, bytes = 0;
  const complete = forEachPage_(offerQuery_(), 'id,mimeType,size', 1000, files => files.forEach(f => {
    if (f.id === ScriptApp.getScriptId()) return;
    const type = f.mimeType.replace('application/vnd.google-apps.', 'Google ');
    byType[type] = (byType[type] || 0) + 1;
    bytes += Number(f.size || 0);
    count++;
  }));
  const types = Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([type, n]) => '  ' + n + '  ' + type);
  Logger.log('%s%s files, about %s in total. The new account needs that much free space.\n%s',
    complete ? '' : 'Ran out of time, so this is a partial count: ', count, gb_(bytes), types.join('\n'));
}

/** Asks Drive what is offered right now. Changes nothing. */
function checkProgress() {
  checkSetup_();
  let offered = 0, left = 0;
  const examples = [];
  const complete = forEachPage_(offerQuery_(), FILE_FIELDS, 100, files => files.forEach(f => {
    if (f.id === ScriptApp.getScriptId()) return;
    if (isPending_(f)) { offered++; return; }
    left++;
    if (examples.length < 10) examples.push('  ' + f.name);
  }));
  Logger.log('%sOffered, waiting for the new account to accept: %s\nNot offered: %s%s\n\n%s',
    complete ? '' : 'Ran out of time, so these are partial counts.\n', offered, left,
    examples.length ? '\n' + examples.join('\n') : '', describeState_());
}

const FILE_FIELDS = 'id,name,permissions(id,emailAddress,role,pendingOwner)';

function offerQuery_() {
  // Shortcuts are only pointers; Drive refuses to transfer them.
  let q = "'me' in owners and trashed = false and mimeType != 'application/vnd.google-apps.shortcut'";
  if (GOOGLE_FILES_ONLY) q += " and mimeType contains 'application/vnd.google-apps.'";
  return q;
}

function newOwnerPermission_(file) {
  return (file.permissions || []).find(p => (p.emailAddress || '').toLowerCase() === email_(NEW_ACCOUNT));
}

function isPending_(file) {
  const p = newOwnerPermission_(file);
  return !!(p && p.pendingOwner);
}

function newState_(mode, limit) {
  return { mode, limit, pageToken: null, permId: null, finished: false, stats: { offered: 0, withdrawn: 0, failed: 0 } };
}

/** Used when the list has to be read again from the start: files already offered get counted again. */
function resetCounts_(state) { state.stats = newState_(state.mode, state.limit).stats; }

/** Works through the file list page by page. Safe to repeat: files already offered are skipped. */
function work_(state, run) {
  const undo = state.mode === 'undo';
  const query = undo ? "'me' in owners and trashed = false" : offerQuery_();
  while (!run.shouldStop()) {
    const page = listPage_(query, FILE_FIELDS, 100, state);
    const files = page.files || [];
    const waiting = files.filter(isPending_);
    // Never give away this script itself while it is running.
    const todo = undo ? waiting : files.filter(f => !isPending_(f) && f.id !== ScriptApp.getScriptId());
    const tally = { ok: 0, failed: 0 };
    let pageDone = true;

    if (todo.length) {
      if (undo) state.permId = newOwnerPermission_(todo[0]).id;
      if (!state.permId) state.permId = findPermissionId_(files, todo);
      pageDone = processFiles_(todo, run,
        chunk => undo ? withdraw_(chunk, state.permId) : offer_(chunk, state.permId),
        done => { tally.ok += done.length; },
        (file, error) => { tally.failed++; run.addFailure(file, error); });
    }

    const limitReached = run.limitReached();
    if (!pageDone && !limitReached) return;   // this same page is read again on the next run

    if (undo) state.stats.withdrawn += tally.ok;
    else state.stats.offered += tally.ok + (state.limit ? 0 : waiting.length);
    state.stats.failed += tally.failed;
    state.pageToken = page.nextPageToken || null;
    if (limitReached || !state.pageToken) { state.finished = true; return; }
  }
}

function finishedMessage_(state) {
  if (state.mode === 'undo') return 'DONE. Withdrew the offers. The new account can still edit those files until you unshare them.';
  if (state.limit) return 'TEST DONE. Now run testWith5Files in Script 2 (new account), then come back and run start.';
  return 'DONE. All files were processed. Now run start in Script 2 (new account).';
}

/** Marks the new account as pending owner on each file. */
function offer_(files, permId) {
  const results = files.map(() => null);
  // Runs one kind of call for the files that still need it, and stores the outcomes.
  const attempt = (needsIt, call) => {
    const which = files.map((f, i) => i).filter(i => needsIt(results[i]));
    if (which.length) call(which.map(i => files[i])).forEach((r, n) => { results[which[n]] = r; });
  };
  const markPending = list => updatePermissions_(list, permId, { role: 'writer', pendingOwner: true }, { fields: 'id,pendingOwner' });

  attempt(() => true, markPending);
  // "Not found" means the file isn't shared with the new account yet, so share it.
  attempt(r => r.notFound, list => createPermissions_(list, { sendNotificationEmail: false, fields: 'id,pendingOwner' }));
  // Some transfers insist on sending the notification email; allow it for those only.
  attempt(r => r.wasCreate && !r.ok && !r.slowDown && !r.serverError, list => createPermissions_(list, { fields: 'id,pendingOwner' }));
  // If the new account just got access through a parent folder, sharing "succeeds" without
  // making it pending owner. Updating the permission again fixes that.
  attempt(r => r.ok && !r.data.pendingOwner, markPending);

  return results.map(r => r.ok && !r.data.pendingOwner
    ? { ok: false, error: 'Shared, but Google did not mark the transfer as pending.' } : r);
}

function withdraw_(files, permId) {
  return updatePermissions_(files, permId, { role: 'writer', pendingOwner: false }, { fields: 'id' });
}

function createPermissions_(files, options) {
  const body = { role: 'writer', type: 'user', emailAddress: email_(NEW_ACCOUNT), pendingOwner: true };
  return callDrive_(files.map(f => ({
    path: f.id + '/permissions', method: 'post', body, options,
    viaService: () => Drive.Permissions.create(body, f.id, options),
  }))).map(r => Object.assign(r, { wasCreate: true }));
}

/** A person's permission id is the same on every file, so it only has to be looked up once. */
function findPermissionId_(files, todo) {
  const known = files.map(newOwnerPermission_).find(p => p);
  if (known) return known.id;
  let last;
  for (const file of todo.slice(0, 5)) {
    last = createPermissions_([file], { sendNotificationEmail: false, fields: 'id' })[0];
    if (!last.ok && !last.slowDown && !last.serverError) last = createPermissions_([file], { fields: 'id' })[0];
    if (last.ok) return last.data.id;
    if (last.slowDown || last.serverError) throw new Error('Google is busy; this will be retried. ' + last.error);
  }
  stopWith_('Could not share files with ' + NEW_ACCOUNT + '. Check the address. Google said: ' + last.error);
}

// ───────────── Shared by both scripts: setup checks, background runs, Drive calls ─────────────

const RUN_BUDGET_MS = 4 * 60 * 1000;   // Google kills any run at 6 minutes, so pause well before that
const BATCH_SIZE = 20;                 // files per batch; shrinks by itself if Google asks to slow down
const API = 'https://www.googleapis.com/drive/v3/files/';
let useUrlFetch = true;                // fast batches; switches to the slower Drive service if the daily limit is hit

/** Runs by itself every 5 minutes until everything is done. You never need to click this one. */
function continueInBackground() {
  withLock_(() => { if (loadState_()) runOnce_(); else removeTriggers_(); });
}

function stop() {
  removeTriggers_();
  PropertiesService.getScriptProperties().setProperty('stopped', 'yes');
  Logger.log('Stopped. Files already processed stay as they are. Run start to continue.');
}

function begin_(mode, limit) {
  checkSetup_();
  const ran = withLock_(() => {
    removeTriggers_();
    const props = PropertiesService.getScriptProperties();
    props.getKeys().filter(k => !k.startsWith('keep_')).forEach(k => props.deleteProperty(k));
    saveState_(newState_(mode, limit));
    if (!limit) ScriptApp.newTrigger('continueInBackground').timeBased().everyMinutes(5).create();
    runOnce_();
  });
  if (!ran) Logger.log('A run is already in progress. Wait a few minutes, or run stop first, then try again.');
}

function runOnce_() {
  const state = loadState_();
  const run = newRun_(state);
  try {
    work_(state, run);
  } finally {
    // Also runs after an error, so the next background run picks up from here.
    saveState_(state);
    run.saveFailures();
  }
  if (state.finished || state.limit) removeTriggers_();
  Logger.log('%s\n%s', state.finished ? finishedMessage_(state)
    : isStopped_() ? 'Stopped.'
    : state.limit ? 'The test ran out of time. Run it again.'
    : 'Still working. This continues by itself every 5 minutes; you can close this tab.', describeState_());
}

function newRun_(state) {
  const startedAt = Date.now();
  const props = PropertiesService.getScriptProperties();
  let failures = JSON.parse(props.getProperty('failures') || '[]');
  const run = {
    batch: BATCH_SIZE,
    succeeded: 0,
    slowDowns: 0,
    room: () => state.limit ? state.limit - run.succeeded : Infinity,
    limitReached: () => !!state.limit && run.succeeded >= state.limit,
    shouldStop: () => run.limitReached() || run.slowDowns >= 5 || Date.now() - startedAt > RUN_BUDGET_MS || isStopped_(),
    addFailure: (file, error) => {
      Logger.log('FAILED  %s  https://drive.google.com/open?id=%s  %s', file.name, file.id, error);
      // Google caps a stored value at 9 KB, so keep a short sample. The full list is in the Executions log.
      if (failures.length < 15 && !failures.some(f => f.id === file.id)) {
        failures.push({ id: file.id, name: String(file.name).slice(0, 40), error: String(error).slice(0, 100) });
      }
    },
    clearFailures: kind => { failures = failures.filter(f => kind && !kind.test(f.error)); },
    saveFailures: () => props.setProperty('failures', JSON.stringify(failures)),
  };
  return run;
}

/** Runs files through action() in batches. Returns false if it had to stop before the end. */
function processFiles_(files, run, action, onDone, onFail) {
  let queue = files.map(file => ({ file, tries: 0 }));
  while (queue.length) {
    if (run.shouldStop()) return false;
    const chunk = queue.splice(0, Math.min(run.batch, run.room()));
    const results = action(chunk.map(item => item.file));
    const done = [], again = [], failed = [];
    let slowDown = false;
    results.forEach((r, i) => {
      const item = chunk[i];
      if (r.ok) done.push(item.file);
      else if (r.slowDown) { slowDown = true; again.push(item); }
      else if (r.serverError && ++item.tries < 4) again.push(item);
      else failed.push([item.file, r.error]);
    });
    run.succeeded += done.length;
    if (done.length) onDone(done);
    failed.forEach(([file, error]) => onFail(file, error));
    queue = again.concat(queue);
    if (slowDown) {
      run.slowDowns = done.length ? 1 : run.slowDowns + 1;
      run.batch = Math.max(2, Math.floor(run.batch / 2));
    } else {
      run.slowDowns = 0;
      if (run.batch < BATCH_SIZE) run.batch++;
    }
    if (again.length) Utilities.sleep(4000);
  }
  return true;
}

function updatePermissions_(files, permId, body, options) {
  return callDrive_(files.map(f => ({
    path: f.id + '/permissions/' + permId, method: 'patch', body, options,
    viaService: () => Drive.Permissions.update(body, f.id, permId, options),
  })));
}

/** Sends the calls in parallel, or one at a time once the daily UrlFetch limit is used up. */
function callDrive_(calls) {
  if (useUrlFetch) {
    const headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
    const requests = calls.map(c => Object.assign({
      url: API + c.path + '?' + Object.entries(c.options).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'),
      method: c.method, headers, muteHttpExceptions: true,
    }, c.body ? { contentType: 'application/json', payload: JSON.stringify(c.body) } : {}));
    try {
      return fetchAll_(requests).map(r => {
        const code = r.getResponseCode(), text = r.getContentText();
        return code === 200 || code === 204 ? { ok: true, data: text ? JSON.parse(text) : {} } : failure_(code, text);
      });
    } catch (e) {
      if (!/too many times/i.test(message_(e))) throw e;
      useUrlFetch = false;
      Logger.log('Daily limit for fast requests reached. Continuing one file at a time.');
    }
  }
  return calls.map(c => {
    try { return { ok: true, data: c.viaService() }; }
    catch (e) { return failure_(e.details && e.details.code, message_(e)); }
  });
}

function fetchAll_(requests) {
  try { return UrlFetchApp.fetchAll(requests); }
  catch (e) {
    if (/too many times/i.test(message_(e))) throw e;
    Utilities.sleep(2000);
    return UrlFetchApp.fetchAll(requests);
  }
}

function failure_(code, text) {
  let error = text;
  try {
    const parsed = JSON.parse(text).error;
    error = parsed.message + ' (' + ((parsed.errors || [])[0] || {}).reason + ')';
  } catch (e) { /* not JSON: use the text as it is */ }
  return {
    ok: false,
    error,
    notFound: code === 404 || (!code && /not found/i.test(text)),
    slowDown: code === 429 || /rate ?limit|too many times/i.test(text),
    serverError: code >= 500 || (!code && /internal error|empty response|backend error|unavailable/i.test(text)),
  };
}

/** Lists one page, starting over from the first page if Google no longer accepts the saved position. */
function listPage_(q, fields, pageSize, position) {
  for (let attempt = 1; ; attempt++) {
    try {
      const options = { q, pageSize, fields: 'nextPageToken,files(' + fields + ')' };
      if (position.pageToken) options.pageToken = position.pageToken;
      return Drive.Files.list(options);
    } catch (e) {
      if (position.pageToken && /page ?token|invalid value/i.test(message_(e))) {
        position.pageToken = null;
        if (position.stats) resetCounts_(position);
      } else if (attempt >= 4) {
        throw e;
      } else {
        Utilities.sleep(2000 * attempt);
      }
    }
  }
}

/** Reads the whole list for the read-only reports. Returns false if time ran out first. */
function forEachPage_(q, fields, pageSize, onFiles) {
  const startedAt = Date.now();
  const position = { pageToken: null };
  do {
    const page = listPage_(q, fields, pageSize, position);
    onFiles(page.files || []);
    position.pageToken = page.nextPageToken || null;
  } while (position.pageToken && Date.now() - startedAt < RUN_BUDGET_MS);
  return !position.pageToken;
}

/** Catches the common setup mistakes before anything is changed. */
function checkSetup_() {
  const valid = address => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email_(address));
  if (!valid(OLD_ACCOUNT) || !valid(NEW_ACCOUNT)) {
    throw new Error('Fill in OLD_ACCOUNT and NEW_ACCOUNT at the top of the script, save, and run again.');
  }
  if (email_(OLD_ACCOUNT) === email_(NEW_ACCOUNT)) throw new Error('OLD_ACCOUNT and NEW_ACCOUNT are the same address.');
  if (typeof Drive === 'undefined' || !Drive.Files.create) {
    throw new Error('Add the Drive API first: left sidebar > Services (+) > Drive API > version v3 > Add.');
  }
  const about = Drive.About.get({ fields: 'user(emailAddress),storageQuota' });
  const expected = OLD_ACCOUNT;
  if (about.user.emailAddress.toLowerCase() !== email_(expected)) {
    throw new Error('This script belongs in ' + expected + ', but you are signed in as ' + about.user.emailAddress
      + '. If that is the same account, copy the address exactly as shown here into both scripts.');
  }
  return about;
}

function describeState_() {
  const state = loadState_();
  if (!state) return 'Not started yet.';
  const failures = JSON.parse(PropertiesService.getScriptProperties().getProperty('failures') || '[]');
  return 'So far: ' + Object.entries(state.stats).map(([k, v]) => k + ' ' + v).join(', ')
    + (failures.length ? '\nProblems (first ' + failures.length + '):\n' + failures.map(f =>
      '  ' + f.name + '  https://drive.google.com/open?id=' + f.id + '  ' + f.error).join('\n') : '');
}

function loadState_() {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty('state') || 'null');
}

function saveState_(state) {
  PropertiesService.getScriptProperties().setProperty('state', JSON.stringify(state));
}

function isStopped_() {
  return PropertiesService.getScriptProperties().getProperty('stopped') === 'yes';
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return false;   // another run is still going
  try { fn(); } finally { lock.releaseLock(); }
  return true;
}

function removeTriggers_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'continueInBackground')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** For problems that retrying can't fix. */
function stopWith_(text) {
  removeTriggers_();
  throw new Error(text);
}

function email_(address) { return String(address).trim().toLowerCase(); }

function message_(e) { return String((e && e.message) || e); }

function gb_(bytes) { return (Number(bytes) / 1e9).toFixed(1) + ' GB'; }
