/**
 * GOOGLE DRIVE OWNERSHIP TRANSFER: SCRIPT 2 of 2 (NEW ACCOUNT)
 *
 * Run this while signed in to the account that WILL own the files, after
 * Script 1 says DONE in the old account. It accepts every ownership offer.
 * The files stay the same files: links, comments, version history and sharing
 * are kept. The old account can still edit them unless you turn on
 * REMOVE_OLD_ACCOUNT_ACCESS below.
 *
 *   1. Fill in the two email addresses below (same as in Script 1).
 *   2. In the left sidebar: Services (+) > Drive API > Add.
 *   3. Save, choose "start" in the toolbar, and click Run.
 *
 * Optional functions you can pick in the toolbar instead of "start":
 *   testWith5Files  accept only 5 files, to try the process first
 *   checkProgress   show what is left, what the old account can still edit, and free space
 *   stop            stop the background work
 */

// ───────────── FILL THIS IN (use the same two lines in both scripts) ─────────────
const OLD_ACCOUNT = 'PASTE_OLD_EMAIL_HERE';   // owns the files now
const NEW_ACCOUNT = 'PASTE_NEW_EMAIL_HERE';   // will own the files

// ───────────── OPTIONAL ─────────────
// After a transfer, Google leaves the old account as an editor of every file.
//   false = keep it that way
//   true  = remove the old account from the transferred files once everything is accepted
const REMOVE_OLD_ACCOUNT_ACCESS = false;

// Files that weren't inside any folder in the old account are put in this folder.
const FOLDER_FOR_LOOSE_FILES = 'From my old account';

// ───────────── NOTHING TO EDIT BELOW THIS LINE ─────────────

function start() { begin_('accept', 0); }

function testWith5Files() { begin_('accept', 5); }

/** Asks Drive what is left. Changes nothing. */
function checkProgress() {
  const about = checkSetup_();
  let ready = 0, other = 0;
  const complete = forEachPage_(acceptQuery_(), 'id,ownedByMe,capabilities(canAcceptOwnership)', 1000, files => files.forEach(f => {
    if (f.ownedByMe) return;
    if (f.capabilities && f.capabilities.canAcceptOwnership) ready++; else other++;
  }));
  const own = ownShares_(true);
  let editable = 0;
  const completeToo = forEachPage_(oldAccessQuery_(), 'id', 1000, files => files.forEach(f => { if (!own.has(f.id)) editable++; }));
  const quota = about.storageQuota;
  Logger.log('%sWaiting for you to accept: %s\nShared with you by the old account but not offered: %s\nTransferred files the old account can still edit: %s\nFree space in this account: %s\n\n%s',
    complete && completeToo ? '' : 'Ran out of time, so these are partial counts.\n', ready, other,
    own.unknown ? 'unknown' : editable,
    quota.limit ? gb_(quota.limit - quota.usage) : 'unlimited', describeState_());
}

function acceptQuery_() {
  return "'" + email_(OLD_ACCOUNT).replace(/'/g, "\\'") + "' in owners and trashed = false"
    + " and mimeType != 'application/vnd.google-apps.shortcut'";
}

function newState_(mode, limit) {
  const stats = { accepted: 0, putInFolder: 0, notOffered: 0, failed: 0 };
  if (REMOVE_OLD_ACCOUNT_ACCESS) Object.assign(stats, { accessRemoved: 0, accessNotRemoved: 0 });
  return { mode, limit, step: 'accept', pageToken: null, folderId: null, finished: false, changedThisPass: 0, passes: 0, stats };
}

/** Used when the list is read again from the start. Files that were changed are never counted twice. */
function resetCounts_(state) {
  if (state.step === 'accept') state.stats.notOffered = state.stats.failed = 0;
  else state.stats.accessNotRemoved = 0;
}

/** Accepts everything first, and only then removes the old account's access (if that option is on). */
function work_(state, run) {
  rememberOwnShares_();
  if (state.step === 'accept') {
    if (!acceptFiles_(state, run)) return;
    if (state.limit || !REMOVE_OLD_ACCOUNT_ACCESS) { state.finished = true; return; }
    state.step = 'removeAccess';
    state.pageToken = null;
    state.changedThisPass = state.passes = 0;
  }
  state.finished = removeOldAccess_(state, run);
}

/** Returns true once a full pass over the list finds nothing more to accept. */
function acceptFiles_(state, run) {
  const myPermId = Drive.About.get({ fields: 'user(permissionId)' }).user.permissionId;
  return repeatUntilNoChange_(state, run, acceptQuery_(), 'id,name,parents,ownedByMe', page => {
    const tally = { notOffered: 0, failed: 0 };
    const pageDone = processFiles_(page.filter(f => !f.ownedByMe), run,
      chunk => updatePermissions_(chunk, myPermId, { role: 'owner' }, { transferOwnership: true, fields: 'id' }),
      done => {
        state.stats.accepted += done.length;
        state.changedThisPass += done.length;
        done.filter(f => !(f.parents || []).length).forEach(f => putInFolder_(f, state, run));
      },
      (file, error) => {
        if (/storageQuota|storage quota|(not enough|out of) storage/i.test(error)) {
          stopWith_('This account is out of storage space. Free some up or upgrade, then run start again. Google said: ' + error);
        }
        if (/pending|transferOwnership|consent|ownership|sufficient ?(file ?)?permissions/i.test(error)) { tally.notOffered++; return; }
        tally.failed++;
        run.addFailure(file, error);
      });
    if (pageDone) {
      state.stats.notOffered += tally.notOffered;
      state.stats.failed += tally.failed;
    }
    return pageDone;
  });
}

/**
 * Returns true once a full pass finds no more access to remove. Access that comes from a parent
 * folder can't be removed from the file itself, but goes away when the folder's turn comes.
 */
function removeOldAccess_(state, run) {
  const keep = ownShares_();
  return repeatUntilNoChange_(state, run, oldAccessQuery_(), 'id,name,permissions(id,emailAddress,role)', page => {
    const todo = page.filter(f => !keep.has(f.id) && oldPermission_(f));
    let failed = 0;
    const pageDone = processFiles_(todo, run,
      chunk => {
        const results = removePermissions_(chunk);
        const removed = results.filter(r => r.ok).length;
        state.stats.accessRemoved += removed;
        state.changedThisPass += removed;
        return results.map(r => r.notFound ? { ok: true } : r);   // already gone, together with its folder's access
      },
      () => {},
      (file, error) => { failed++; run.addFailure(file, 'Could not remove the old account: ' + error); });
    if (pageDone) state.stats.accessNotRemoved += failed;
    return pageDone;
  });
}

/**
 * Goes through the list page by page. Changed files leave the list, which can shift later pages,
 * so the whole list is read again until a full pass changes nothing.
 */
function repeatUntilNoChange_(state, run, query, fields, doPage) {
  while (!run.shouldStop()) {
    const page = listPage_(query, fields, 100, state);
    const pageDone = doPage(page.files || []);
    if (run.limitReached()) return true;
    if (!pageDone) return false;   // this same page is read again on the next run
    state.pageToken = page.nextPageToken || null;
    if (state.pageToken) continue;
    if (!state.changedThisPass) return true;
    if (state.step === 'removeAccess' && ++state.passes >= 15) {
      // The same files keep coming back: they sit in a folder that still gives the old account access.
      state.stats.accessNotRemoved += state.changedThisPass;
      return true;
    }
    state.changedThisPass = 0;
    resetCounts_(state);
    if (state.step === 'accept') run.clearFailures();
    else run.clearFailures(/^Could not remove/);
  }
  return false;
}

function finishedMessage_(state) {
  if (state.limit) {
    return 'TEST DONE. Check those files in Drive, then run start in Script 1 (old account).'
      + (REMOVE_OLD_ACCOUNT_ACCESS ? ' The test does not remove the old account\'s access; start does.' : '');
  }
  if (!REMOVE_OLD_ACCOUNT_ACCESS) return 'DONE. Nothing is left to accept. The old account can still edit the files.';
  return 'DONE. Nothing is left to accept. ' + (state.stats.accessNotRemoved
    ? 'The old account could not be removed from ' + state.stats.accessNotRemoved + ' files. Check the sharing of the folders they are in.'
    : 'The old account\'s access to the transferred files was removed.');
}

// ───────────── Removing the old account's access ─────────────

/** Files this account owns that the old account can edit. */
function oldAccessQuery_() {
  return "'me' in owners and '" + email_(OLD_ACCOUNT).replace(/'/g, "\\'") + "' in writers and trashed = false";
}

function oldPermission_(file) {
  return (file.permissions || []).find(p => p.role !== 'owner' && (p.emailAddress || '').toLowerCase() === email_(OLD_ACCOUNT));
}

function removePermissions_(files) {
  return callDrive_(files.map(f => {
    const permId = oldPermission_(f).id;
    return { path: f.id + '/permissions/' + permId, method: 'delete', options: {},
      viaService: () => Drive.Permissions.remove(f.id, permId) };
  }));
}

/**
 * Before anything is accepted, notes which of your own files you had already shared with the
 * old account, so the removal only touches transferred files. Kept when start is run again.
 */
function rememberOwnShares_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('keep_account') === email_(OLD_ACCOUNT)) return;
  const ids = new Set();
  const complete = forEachPage_(oldAccessQuery_(), 'id', 1000, files => files.forEach(f => ids.add(f.id)));
  const usable = complete && ids.size <= 5000;   // Google limits how much a script can store
  const list = usable ? [...ids] : [];
  const parts = Math.ceil(list.length / 150);
  for (let i = 0; i < parts; i++) props.setProperty('keep_' + i, list.slice(i * 150, (i + 1) * 150).join(','));
  props.setProperty('keep_parts', usable ? String(parts) : 'too many');
  props.setProperty('keep_account', email_(OLD_ACCOUNT));
}

function ownShares_(justAsking) {
  const props = PropertiesService.getScriptProperties();
  const parts = props.getProperty('keep_parts');
  if (justAsking && !Number.isInteger(parseInt(parts, 10))) return Object.assign(new Set(), { unknown: true });
  if (parts === 'too many') {
    stopWith_('The files were transferred, but the old account still has access. You had already shared too many of your own '
      + 'files with it for this script to tell them apart. Remove its access in Drive instead.');
  }
  const ids = new Set();
  for (let i = 0; i < Number(parts); i++) props.getProperty('keep_' + i).split(',').forEach(id => ids.add(id));
  return ids;
}

/** A file with no visible folder would be hard to find in the new account, so give it one. */
function putInFolder_(file, state, run) {
  try {
    const parents = Drive.Files.get(file.id, { fields: 'parents' }).parents || [];
    if (parents.length) return;
    if (!state.folderId) state.folderId = looseFilesFolder_();
    Drive.Files.update({}, file.id, null, { addParents: state.folderId, fields: 'id' });
    state.stats.putInFolder++;
  } catch (e) {
    run.addFailure(file, 'You own it now, but it could not be put in the folder: ' + message_(e));
  }
}

function looseFilesFolder_() {
  const name = FOLDER_FOR_LOOSE_FILES.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const found = Drive.Files.list({ fields: 'files(id)', pageSize: 1,
    q: "name = '" + name + "' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and 'me' in owners and trashed = false" });
  if (found.files && found.files.length) return found.files[0].id;
  return Drive.Files.create({ name: FOLDER_FOR_LOOSE_FILES, mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' }).id;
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
  const expected = NEW_ACCOUNT;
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
