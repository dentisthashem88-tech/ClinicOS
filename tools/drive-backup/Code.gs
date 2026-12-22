// ClinicOS: receives the nightly ENCRYPTED backup from GitHub Actions and saves it in Google Drive.
// It can only see files it created itself (drive.file scope). The backup stays encrypted here.
const FOLDER = 'ClinicOS Backups', KEEP_DAYS = 90, KEEP_MIN = 30;
const API = 'https://www.googleapis.com/drive/v3/files';
const props = () => PropertiesService.getScriptProperties();

// Run once after deploying as a web app: prints the value for the GitHub secret GDRIVE_UPLOAD_URL.
function showSecret() {
  const url = ScriptApp.getService().getUrl();
  if (!url) throw new Error('Deploy as a web app first');
  let key = props().getProperty('KEY');
  if (!key) { key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); props().setProperty('KEY', key); }
  folder();
  console.log(url.replace(/\/dev$/, '/exec') + '?k=' + key);
}

function doPost(e) {
  try {
    const key = props().getProperty('KEY');
    if (!key || (e.parameter.k || '') !== key) return out({ ok: false, error: 'denied' });
    const name = e.parameter.name || '';
    if (!/^clinicos-\d{8}-\d{4}\.sql\.gz\.gpg$/.test(name)) return out({ ok: false, error: 'bad name' });
    const bytes = Utilities.base64Decode(e.postData.contents);
    if (bytes.length < 10000) return out({ ok: false, error: 'too small' });
    const b = 'clinicos' + Utilities.getUuid();
    const head = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: name, parents: [folder()] }) +
      '\r\n--' + b + '\r\nContent-Type: application/octet-stream\r\n\r\n';
    const body = Utilities.newBlob(head).getBytes().concat(bytes, Utilities.newBlob('\r\n--' + b + '--').getBytes());
    const f = call('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size,md5Checksum',
      { method: 'post', contentType: 'multipart/related; boundary=' + b, payload: body });
    let cleaned = true;
    try { clean(); } catch (x) { cleaned = false; }
    return out({ ok: true, size: +f.size, md5: f.md5Checksum, cleaned: cleaned });
  } catch (x) { console.error(x); return out({ ok: false, error: 'server' }); }
}

function folder() {
  const id = props().getProperty('FOLDER');
  if (id) { try { if (!call(API + '/' + id + '?fields=trashed').trashed) return id; } catch (x) { /* make a new one */ } }
  const f = call(API + '?fields=id', { method: 'post', contentType: 'application/json',
    payload: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) });
  props().setProperty('FOLDER', f.id);
  return f.id;
}

// Moves copies older than KEEP_DAYS to the trash, but always keeps the newest KEEP_MIN.
function clean() {
  const q = "'" + folder() + "' in parents and trashed=false and name contains 'clinicos-'";
  const files = call(API + '?pageSize=1000&orderBy=createdTime desc&fields=files(id,createdTime)&q='.replace(/ /g, '%20') + encodeURIComponent(q)).files;
  const old = Date.now() - KEEP_DAYS * 864e5;
  files.slice(KEEP_MIN).filter((f) => new Date(f.createdTime).getTime() < old)
    .forEach((f) => call(API + '/' + f.id, { method: 'patch', contentType: 'application/json', payload: '{"trashed":true}' }));
}

function call(url, o) {
  return JSON.parse(UrlFetchApp.fetch(url, Object.assign({ headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }, o || {})).getContentText());
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
