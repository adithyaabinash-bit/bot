#!/usr/bin/env node
/**
 * Applies Minecraft Java Edition 26.3 (protocol 777) data and runtime protocol
 * support across minecraft-data, minecraft-protocol, prismarine-chunk, and mineflayer.
 *
 * Idempotent: safe to run repeatedly and wired into package.json postinstall.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const NM = path.join(ROOT, 'node_modules');

function exists(p) {
  return fs.existsSync(p);
}

function read(p) {
  return fs.readFileSync(p, 'utf8');
}

function writeIfChanged(p, next) {
  const prev = exists(p) ? read(p) : null;
  if (prev !== next) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, next);
    return true;
  }
  return false;
}

function replaceOnce(src, find, rep, label) {
  if (src.includes(rep)) return src;
  if (!src.includes(find)) {
    throw new Error(`[26.3-setup] Pattern not found for: ${label}`);
  }
  return src.replace(find, rep);
}

function applyMinecraftData() {
  const mcDataRoot = path.join(NM, 'minecraft-data');
  if (!exists(mcDataRoot)) return;

  const src263 = path.join(ROOT, 'backend', 'data', 'pc', '26.3');
  const dst263 = path.join(mcDataRoot, 'minecraft-data', 'data', 'pc', '26.3');
  if (exists(src263)) {
    fs.mkdirSync(dst263, { recursive: true });
    for (const file of fs.readdirSync(src263)) {
      fs.copyFileSync(path.join(src263, file), path.join(dst263, file));
    }
  }

  const srcWin = path.join(ROOT, 'backend', 'data', 'pc', '1.20.3', 'windows.json');
  const dstWin = path.join(mcDataRoot, 'minecraft-data', 'data', 'pc', '1.20.3', 'windows.json');
  if (exists(srcWin)) {
    fs.mkdirSync(path.dirname(dstWin), { recursive: true });
    fs.copyFileSync(srcWin, dstWin);
  }

  // 1. pc/common/versions.json
  const versionsPath = path.join(mcDataRoot, 'minecraft-data', 'data', 'pc', 'common', 'versions.json');
  const versions = JSON.parse(read(versionsPath));
  if (!versions.includes('26.3')) {
    versions.push('26.3');
    writeIfChanged(versionsPath, JSON.stringify(versions, null, 2) + '\n');
  }

  // 2. pc/common/features.json
  const featuresPath = path.join(mcDataRoot, 'minecraft-data', 'data', 'pc', 'common', 'features.json');
  const features = JSON.parse(read(featuresPath));
  const ensureFeatures = [
    {
      name: 'entityActionUsesStringMapper',
      description: 'entity_action packet uses string mappings instead of numeric actionId',
      versions: ['1.21.6', 'latest'],
    },
    {
      name: 'playerActionHasChangeDestroyDirection',
      description:
        "ServerboundPlayerActionPacket's action enum gained CHANGE_DESTROY_DIRECTION at id 1, shifting abort/finish digging to 2/3 and release-use-item to 6 (drop item is 5)",
      versions: ['26.3', 'latest'],
    },
    {
      name: 'swingUsesPunchPacket',
      description:
        '26.3 replaced serverbound swing (arm_animation, with a hand) by the empty punch packet; the server now decides the hand and animates it with clientbound swing_animation',
      versions: ['26.3', 'latest'],
    },
    {
      name: 'teleportConfirmHasPosition',
      description:
        'serverbound accept_teleportation (teleport_confirm) echoes the resolved position and rotation after the id; only the newest pending teleport is answered',
      versions: ['26.3', 'latest'],
    },
    {
      name: 'animateWithoutSwings',
      description:
        'ClientboundAnimatePacket keeps only wake up (0), critical hit (1) and magic critical hit (2); arm swings come in the swing_animation packet',
      versions: ['26.3', 'latest'],
    },
  ];
  let featChanged = false;
  for (const feat of ensureFeatures) {
    const existing = features.find((f) => f.name === feat.name);
    if (!existing) {
      features.push(feat);
      featChanged = true;
    } else if (JSON.stringify(existing.versions) !== JSON.stringify(feat.versions)) {
      existing.versions = feat.versions;
      featChanged = true;
    }
  }
  if (featChanged) {
    writeIfChanged(featuresPath, JSON.stringify(features, null, 2) + '\n');
  }

  // 3. data/dataPaths.json
  const dataPathsFile = path.join(mcDataRoot, 'minecraft-data', 'data', 'dataPaths.json');
  const dataPaths = JSON.parse(read(dataPathsFile));
  dataPaths.pc['26.3'] = {
    attributes: 'pc/26.3',
    blockCollisionShapes: 'pc/26.3',
    blocks: 'pc/26.3',
    blockLoot: 'pc/26.3',
    biomes: 'pc/26.3',
    commands: 'pc/26.3',
    effects: 'pc/26.3',
    enchantments: 'pc/26.3',
    entities: 'pc/26.3',
    entityLoot: 'pc/26.3',
    foods: 'pc/26.3',
    instruments: 'pc/26.3',
    items: 'pc/26.3',
    language: 'pc/26.3',
    loginPacket: 'pc/26.3',
    mapIcons: 'pc/1.20.2',
    materials: 'pc/26.3',
    particles: 'pc/26.3',
    protocol: 'pc/26.3',
    recipes: 'pc/26.3',
    sounds: 'pc/26.3',
    tints: 'pc/26.3',
    version: 'pc/26.3',
    windows: 'pc/1.20.3',
    proto: 'pc/26.3',
  };
  writeIfChanged(dataPathsFile, JSON.stringify(dataPaths, null, 2) + '\n');

  // 4. minecraft-data/data.js
  const dataJsPath = path.join(mcDataRoot, 'data.js');
  let dataJs = read(dataJsPath);
  if (!dataJs.includes("'26.3': {")) {
    const anchor = `    '26.1': {
      get attributes () { return require("./minecraft-data/data/pc/26.1/attributes.json") },
      get blockCollisionShapes () { return require("./minecraft-data/data/pc/26.1/blockCollisionShapes.json") },
      get blocks () { return require("./minecraft-data/data/pc/26.1/blocks.json") },
      get blockLoot () { return require("./minecraft-data/data/pc/1.20/blockLoot.json") },
      get biomes () { return require("./minecraft-data/data/pc/26.1/biomes.json") },
      get commands () { return require("./minecraft-data/data/pc/26.1/commands.json") },
      get effects () { return require("./minecraft-data/data/pc/26.1/effects.json") },
      get enchantments () { return require("./minecraft-data/data/pc/26.1/enchantments.json") },
      get entities () { return require("./minecraft-data/data/pc/26.1/entities.json") },
      get entityLoot () { return require("./minecraft-data/data/pc/1.20/entityLoot.json") },
      get foods () { return require("./minecraft-data/data/pc/26.1/foods.json") },
      get instruments () { return require("./minecraft-data/data/pc/26.1/instruments.json") },
      get items () { return require("./minecraft-data/data/pc/26.1/items.json") },
      get language () { return require("./minecraft-data/data/pc/26.1/language.json") },
      get loginPacket () { return require("./minecraft-data/data/pc/26.1/loginPacket.json") },
      get mapIcons () { return require("./minecraft-data/data/pc/1.20.2/mapIcons.json") },
      get materials () { return require("./minecraft-data/data/pc/26.1/materials.json") },
      get particles () { return require("./minecraft-data/data/pc/26.1/particles.json") },
      get protocol () { return require("./minecraft-data/data/pc/26.1/protocol.json") },
      get recipes () { return require("./minecraft-data/data/pc/26.1/recipes.json") },
      get sounds () { return require("./minecraft-data/data/pc/26.1/sounds.json") },
      get tints () { return require("./minecraft-data/data/pc/26.1/tints.json") },
      get version () { return require("./minecraft-data/data/pc/26.1/version.json") },
      get windows () { return require("./minecraft-data/data/pc/1.16.1/windows.json") },
      proto: __dirname + '/minecraft-data/data/pc/latest/proto.yml'
    }`;

    const addition = `${anchor},
    '26.3': {
      get attributes () { return require("./minecraft-data/data/pc/26.3/attributes.json") },
      get blockCollisionShapes () { return require("./minecraft-data/data/pc/26.3/blockCollisionShapes.json") },
      get blocks () { return require("./minecraft-data/data/pc/26.3/blocks.json") },
      get blockLoot () { return require("./minecraft-data/data/pc/26.3/blockLoot.json") },
      get biomes () { return require("./minecraft-data/data/pc/26.3/biomes.json") },
      get commands () { return require("./minecraft-data/data/pc/26.3/commands.json") },
      get effects () { return require("./minecraft-data/data/pc/26.3/effects.json") },
      get enchantments () { return require("./minecraft-data/data/pc/26.3/enchantments.json") },
      get entities () { return require("./minecraft-data/data/pc/26.3/entities.json") },
      get entityLoot () { return require("./minecraft-data/data/pc/26.3/entityLoot.json") },
      get foods () { return require("./minecraft-data/data/pc/26.3/foods.json") },
      get instruments () { return require("./minecraft-data/data/pc/26.3/instruments.json") },
      get items () { return require("./minecraft-data/data/pc/26.3/items.json") },
      get language () { return require("./minecraft-data/data/pc/26.3/language.json") },
      get loginPacket () { return require("./minecraft-data/data/pc/26.3/loginPacket.json") },
      get mapIcons () { return require("./minecraft-data/data/pc/1.20.2/mapIcons.json") },
      get materials () { return require("./minecraft-data/data/pc/26.3/materials.json") },
      get particles () { return require("./minecraft-data/data/pc/26.3/particles.json") },
      get protocol () { return require("./minecraft-data/data/pc/26.3/protocol.json") },
      get recipes () { return require("./minecraft-data/data/pc/26.3/recipes.json") },
      get sounds () { return require("./minecraft-data/data/pc/26.3/sounds.json") },
      get tints () { return require("./minecraft-data/data/pc/26.3/tints.json") },
      get version () { return require("./minecraft-data/data/pc/26.3/version.json") },
      get windows () { return require("./minecraft-data/data/pc/1.20.3/windows.json") },
      proto: __dirname + '/minecraft-data/data/pc/26.3/proto.yml'
    }`;

    dataJs = replaceOnce(dataJs, anchor, addition, 'minecraft-data/data.js 26.3 entry');
    writeIfChanged(dataJsPath, dataJs);
  }
}

function applyMinecraftProtocol() {
  const mpRoot = path.join(NM, 'minecraft-protocol');
  if (!exists(mpRoot)) return;

  // 1. src/version.js
  const versionPath = path.join(mpRoot, 'src', 'version.js');
  let versionJs = read(versionPath);
  if (!versionJs.includes("'26.3'")) {
    versionJs = replaceOnce(
      versionJs,
      "'1.21.11', '26.1']",
      "'1.21.11', '26.1', '26.3']",
      'minecraft-protocol/src/version.js'
    );
    writeIfChanged(versionPath, versionJs);
  }

  // 2. src/datatypes/minecraft.js (entityDelta codec for 26.3)
  const mcTypesPath = path.join(mpRoot, 'src', 'datatypes', 'minecraft.js');
  let mcTypes = read(mcTypesPath);
  if (!mcTypes.includes('entityDelta:')) {
    mcTypes = replaceOnce(
      mcTypes,
      "  lpVec3: [readLpVec3, writeLpVec3, sizeOfLpVec3]\n}",
      "  lpVec3: [readLpVec3, writeLpVec3, sizeOfLpVec3],\n  entityDelta: [readEntityDelta, writeEntityDelta, sizeOfEntityDelta]\n}",
      'minecraft-protocol datatypes exports'
    );
    const entityDeltaFns = `
function readEntityDelta (buffer, offset) {
  let cursor = offset
  const props = readVarInt(buffer, cursor)
  cursor += props.size
  const onGround = (props.value & 1) !== 0
  const stepCount = props.value >>> 1

  const steps = []
  if (stepCount <= 0) {
    if (cursor + 6 > buffer.length) throw new PartialReadError('Unexpected buffer end while reading entityDelta (linear)')
    steps.push({
      dX: buffer.readInt16BE(cursor),
      dY: buffer.readInt16BE(cursor + 2),
      dZ: buffer.readInt16BE(cursor + 4),
      ticks: 0
    })
    cursor += 6
  } else {
    for (let i = 0; i < stepCount; i++) {
      const ticksResult = readVarInt(buffer, cursor)
      cursor += ticksResult.size
      if (cursor + 6 > buffer.length) throw new PartialReadError('Unexpected buffer end while reading entityDelta (stepped)')
      steps.push({
        dX: buffer.readInt16BE(cursor),
        dY: buffer.readInt16BE(cursor + 2),
        dZ: buffer.readInt16BE(cursor + 4),
        ticks: ticksResult.value
      })
      cursor += 6
    }
  }

  return { value: { onGround, steps }, size: cursor - offset }
}

function writeEntityDelta (value, buffer, offset) {
  const { onGround, steps } = value
  const useLinear = steps.length === 1 && steps[0].ticks === 0
  const stepCount = useLinear ? 0 : steps.length
  const properties = (onGround ? 1 : 0) | (stepCount << 1)

  offset = writeVarInt(properties, buffer, offset)
  if (useLinear) {
    buffer.writeInt16BE(steps[0].dX, offset)
    buffer.writeInt16BE(steps[0].dY, offset + 2)
    buffer.writeInt16BE(steps[0].dZ, offset + 4)
    offset += 6
  } else {
    for (const step of steps) {
      offset = writeVarInt(step.ticks, buffer, offset)
      buffer.writeInt16BE(step.dX, offset)
      buffer.writeInt16BE(step.dY, offset + 2)
      buffer.writeInt16BE(step.dZ, offset + 4)
      offset += 6
    }
  }
  return offset
}

function sizeOfEntityDelta (value) {
  const { onGround, steps } = value
  const useLinear = steps.length === 1 && steps[0].ticks === 0
  const stepCount = useLinear ? 0 : steps.length
  const properties = (onGround ? 1 : 0) | (stepCount << 1)

  let size = sizeOfVarInt(properties)
  if (useLinear) {
    size += 6
  } else {
    for (const step of steps) {
      size += sizeOfVarInt(step.ticks) + 6
    }
  }
  return size
}
`;
    mcTypes = replaceOnce(
      mcTypes,
      'function readVarLong (buffer, offset) {',
      entityDeltaFns + '\nfunction readVarLong (buffer, offset) {',
      'minecraft-protocol entityDelta fns'
    );
    writeIfChanged(mcTypesPath, mcTypes);
  }

  // 3. src/datatypes/compiler-minecraft.js
  const compilerPath = path.join(mpRoot, 'src', 'datatypes', 'compiler-minecraft.js');
  let compiler = read(compilerPath);
  if (!compiler.includes('entityDelta:')) {
    compiler = replaceOnce(
      compiler,
      "    lpVec3: ['native', minecraft.lpVec3[0]]",
      "    lpVec3: ['native', minecraft.lpVec3[0]],\n    entityDelta: ['native', minecraft.entityDelta[0]]",
      'compiler Read entityDelta'
    );
    compiler = replaceOnce(
      compiler,
      "    lpVec3: ['native', minecraft.lpVec3[1]]",
      "    lpVec3: ['native', minecraft.lpVec3[1]],\n    entityDelta: ['native', minecraft.entityDelta[1]]",
      'compiler Write entityDelta'
    );
    compiler = replaceOnce(
      compiler,
      "    lpVec3: ['native', minecraft.lpVec3[2]]",
      "    lpVec3: ['native', minecraft.lpVec3[2]],\n    entityDelta: ['native', minecraft.entityDelta[2]]",
      'compiler SizeOf entityDelta'
    );
    writeIfChanged(compilerPath, compiler);
  }

  // 4. src/client/chat.js (26.3 strict lastSeenMessages checksum fix)
  const chatPath = path.join(mpRoot, 'src', 'client', 'chat.js');
  let chat = read(chatPath);
  if (!chat.includes('const lastSeenMessages = []')) {
    chat = replaceOnce(
      chat,
      `    const acknowledgements = []

    for (let i = 0; i < client._lastSeenMessages.capacity; i++) {
      const idx = (client._lastSeenMessages.offset + i) % 20
      const message = client._lastSeenMessages[idx]
      if (message) {
        acc |= 1 << i
        acknowledgements.push(message.signature)
        message.pending = false
      }
    }

    const bitset = Buffer.allocUnsafe(3)
    bitset[0] = acc & 0xFF
    bitset[1] = (acc >> 8) & 0xFF
    bitset[2] = (acc >> 16) & 0xFF

    return {
      acknowledgements,
      acknowledged: bitset
    }`,
      `    const acknowledgements = []
    const lastSeenMessages = []

    for (let i = 0; i < client._lastSeenMessages.capacity; i++) {
      const idx = (client._lastSeenMessages.offset + i) % 20
      const message = client._lastSeenMessages[idx]
      if (message) {
        acc |= 1 << i
        acknowledgements.push(message.signature)
        lastSeenMessages.push(message)
        message.pending = false
      }
    }

    const bitset = Buffer.allocUnsafe(3)
    bitset[0] = acc & 0xFF
    bitset[1] = (acc >> 8) & 0xFF
    bitset[2] = (acc >> 16) & 0xFF

    return {
      acknowledgements,
      acknowledged: bitset,
      checksum: computeChatChecksum(lastSeenMessages)
    }`,
      'client/chat.js getAcknowledgements'
    );
    chat = replaceOnce(
      chat,
      `      if (mcData.supportFeature('useChatSessions')) { // 1.19.3+
        const { acknowledged, acknowledgements } = getAcknowledgements()
        const canSign = client.profileKeys && client._session
        const chatPacket = {
          command,
          timestamp: options.timestamp,
          salt: options.salt,
          argumentSignatures: canSign ? signaturesForCommand(command, options.timestamp, options.salt, options.preview, acknowledgements) : [],
          messageCount: client._lastSeenMessages.pending,
          checksum: computeChatChecksum(client._lastSeenMessages), // 1.21.5+
          acknowledged
        }`,
      `      if (mcData.supportFeature('useChatSessions')) { // 1.19.3+
        const { acknowledged, acknowledgements, checksum } = getAcknowledgements()
        const canSign = client.profileKeys && client._session
        const chatPacket = {
          command,
          timestamp: options.timestamp,
          salt: options.salt,
          argumentSignatures: canSign ? signaturesForCommand(command, options.timestamp, options.salt, options.preview, acknowledgements) : [],
          messageCount: client._lastSeenMessages.pending,
          checksum, // 1.21.5+
          acknowledged
        }`,
      'client/chat.js chat_command checksum'
    );
    chat = replaceOnce(
      chat,
      `    if (mcData.supportFeature('useChatSessions')) {
      const { acknowledgements, acknowledged } = getAcknowledgements()
      client.write('chat_message', {
        message,
        timestamp: options.timestamp,
        salt: options.salt,
        signature: (client.profileKeys && client._session) ? client.signMessage(message, options.timestamp, options.salt, undefined, acknowledgements) : undefined,
        offset: client._lastSeenMessages.pending,
        checksum: computeChatChecksum(client._lastSeenMessages), // 1.21.5+
        acknowledged
      })`,
      `    if (mcData.supportFeature('useChatSessions')) {
      const { acknowledgements, acknowledged, checksum } = getAcknowledgements()
      client.write('chat_message', {
        message,
        timestamp: options.timestamp,
        salt: options.salt,
        signature: (client.profileKeys && client._session) ? client.signMessage(message, options.timestamp, options.salt, undefined, acknowledgements) : undefined,
        offset: client._lastSeenMessages.pending,
        checksum, // 1.21.5+
        acknowledged
      })`,
      'client/chat.js chat_message checksum'
    );
    writeIfChanged(chatPath, chat);
  }

  // 5. src/server/login.js (sessionId on success for 26.2+ protocol)
  const serverLoginPath = path.join(mpRoot, 'src', 'server', 'login.js');
  let serverLogin = read(serverLoginPath);
  if (!serverLogin.includes('sessionId:')) {
    serverLogin = replaceOnce(
      serverLogin,
      `    client.write('success', {
      uuid: client.uuid,
      username: client.username,
      properties: []
    })`,
      `    client.write('success', {
      uuid: client.uuid,
      username: client.username,
      properties: [],
      sessionId: require('crypto').randomUUID()
    })`,
      'server/login.js success sessionId'
    );
    writeIfChanged(serverLoginPath, serverLogin);
  }
}

function applyPrismarineChunk() {
  const pcRoot = path.join(NM, 'prismarine-chunk');
  if (!exists(pcRoot)) return;

  // 1. src/index.js
  const idxPath = path.join(pcRoot, 'src', 'index.js');
  let idx = read(idxPath);
  if (!idx.includes("26.3: require('./pc/1.18/chunk')")) {
    idx = replaceOnce(
      idx,
      "    26.1: require('./pc/1.18/chunk')",
      "    26.1: require('./pc/1.18/chunk'),\n    26.2: require('./pc/1.18/chunk'),\n    26.3: require('./pc/1.18/chunk')",
      'prismarine-chunk/src/index.js'
    );
    writeIfChanged(idxPath, idx);
  }

  // 2. src/pc/common/BitArrayNoSpan.js
  const bitPath = path.join(pcRoot, 'src', 'pc', 'common', 'BitArrayNoSpan.js');
  let bit = read(bitPath);
  if (!bit.includes('toByteArray ()')) {
    bit = replaceOnce(
      bit,
      `    return array
  }

  static fromLongArray`,
      `    return array
  }

  toByteArray () {
    const bytes = []
    for (let i = 0; i < this.capacity; i++) {
      const byteIndex = i >> 3
      const bitIndex = i & 7
      if (!bytes[byteIndex]) bytes[byteIndex] = 0
      if (this.get(i)) bytes[byteIndex] |= (1 << bitIndex)
    }
    let end = bytes.length
    while (end > 0 && !bytes[end - 1]) end--
    return bytes.slice(0, end)
  }

  static fromLongArray`,
      'BitArrayNoSpan toByteArray'
    );
    bit = replaceOnce(
      bit,
      `    return bitArray
  }

  static or (a, b)`,
      `    return bitArray
  }

  static fromByteArray (bytes, bitsPerValue) {
    const bitArray = new BitArray({
      capacity: Math.floor(8 / bitsPerValue) * bytes.length,
      bitsPerValue
    })
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]
      for (let b = 0; b < 8; b++) {
        if ((byte >> b) & 1) {
          bitArray.set(i * 8 + b, 1)
        }
      }
    }
    return bitArray
  }

  static or (a, b)`,
      'BitArrayNoSpan fromByteArray'
    );
    writeIfChanged(bitPath, bit);
  }

  // 3. src/pc/1.18/ChunkColumn.js
  const colPath = path.join(pcRoot, 'src', 'pc', '1.18', 'ChunkColumn.js');
  let col = read(colPath);
  if (!col.includes('lightMasksAreByteArrays')) {
    col = replaceOnce(
      col,
      "  const hasFluidCount = mcData.version['>=']('26.1')",
      "  const hasFluidCount = mcData.version['>=']('26.1')\n  const lightMasksAreByteArrays = mcData.version['>=']('26.3')",
      'ChunkColumn lightMasksAreByteArrays flag'
    );
    col = replaceOnce(
      col,
      `        const incomingLightMask = BitArray.fromLongArray(pLightMask, 1)
        const incomingEmptyMask = BitArray.fromLongArray(pEmptyMask, 1)`,
      `        const incomingLightMask = lightMasksAreByteArrays ? BitArray.fromByteArray(pLightMask, 1) : BitArray.fromLongArray(pLightMask, 1)
        const incomingEmptyMask = lightMasksAreByteArrays ? BitArray.fromByteArray(pEmptyMask, 1) : BitArray.fromLongArray(pEmptyMask, 1)`,
      'ChunkColumn loadParsedLight'
    );
    col = replaceOnce(
      col,
      `        skyLightMask: this.skyLightMask.toLongArray(),
        blockLightMask: this.blockLightMask.toLongArray(),
        emptySkyLightMask: this.emptySkyLightMask.toLongArray(),
        emptyBlockLightMask: this.emptyBlockLightMask.toLongArray()`,
      `        skyLightMask: lightMasksAreByteArrays ? this.skyLightMask.toByteArray() : this.skyLightMask.toLongArray(),
        blockLightMask: lightMasksAreByteArrays ? this.blockLightMask.toByteArray() : this.blockLightMask.toLongArray(),
        emptySkyLightMask: lightMasksAreByteArrays ? this.emptySkyLightMask.toByteArray() : this.emptySkyLightMask.toLongArray(),
        emptyBlockLightMask: lightMasksAreByteArrays ? this.emptyBlockLightMask.toByteArray() : this.emptyBlockLightMask.toLongArray()`,
      'ChunkColumn dumpLight'
    );
    writeIfChanged(colPath, col);
  }
}

function applyMineflayer() {
  const mfRoot = path.join(NM, 'mineflayer');
  if (!exists(mfRoot)) return;

  // 1. lib/version.js
  const mfVerPath = path.join(mfRoot, 'lib', 'version.js');
  let mfVer = read(mfVerPath);
  if (!mfVer.includes("'26.3'")) {
    mfVer = replaceOnce(
      mfVer,
      "'1.21.11', '26.1']",
      "'1.21.11', '26.1', '26.3']",
      'mineflayer/lib/version.js'
    );
    writeIfChanged(mfVerPath, mfVer);
  }

  // 2. lib/playerActionIds.js
  const actionIdsPath = path.join(mfRoot, 'lib', 'playerActionIds.js');
  writeIfChanged(
    actionIdsPath,
    `// ids of ServerboundPlayerActionPacket's action enum (block_dig status).
// 26.3 inserted CHANGE_DESTROY_DIRECTION at id 1, shifting abort/finish/releaseUseItem.
module.exports = { getPlayerActionIds }

function getPlayerActionIds (bot) {
  const shifted = bot.supportFeature('playerActionHasChangeDestroyDirection')
  return {
    start: 0,
    abort: shifted ? 2 : 1,
    finish: shifted ? 3 : 2,
    releaseUseItem: shifted ? 6 : 5
  }
}
`
  );

  // 3. lib/particle.js
  const partPath = path.join(mfRoot, 'lib', 'particle.js');
  let part = read(partPath);
  if (!part.includes('packet.xMaxSpeed')) {
    part = replaceOnce(
      part,
      '          packet.velocityOffset,\n          packet.longDistance',
      '          packet.velocityOffset ?? packet.xMaxSpeed,\n          packet.longDistance',
      'mineflayer/lib/particle.js'
    );
    writeIfChanged(partPath, part);
  }

  // 4. lib/plugins/digging.js
  const digPath = path.join(mfRoot, 'lib', 'plugins', 'digging.js');
  let dig = read(digPath);
  if (!dig.includes('getPlayerActionIds')) {
    dig = replaceOnce(
      dig,
      "const { Vec3 } = require('vec3')",
      "const { Vec3 } = require('vec3')\nconst { getPlayerActionIds } = require('../playerActionIds')",
      'digging import getPlayerActionIds'
    );
    dig = replaceOnce(
      dig,
      'function inject (bot) {',
      'function inject (bot) {\n  const digStatus = getPlayerActionIds(bot)',
      'digging digStatus init'
    );
    dig = replaceOnce(dig, 'status: 0, // start digging', 'status: digStatus.start,', 'digging start');
    dig = replaceOnce(dig, 'status: 2, // finish digging', 'status: digStatus.finish,', 'digging finish');
    dig = replaceOnce(dig, 'status: 1, // cancel digging', 'status: digStatus.abort,', 'digging abort');
    writeIfChanged(digPath, dig);
  }

  // 5. lib/plugins/inventory.js
  const invPath = path.join(mfRoot, 'lib', 'plugins', 'inventory.js');
  let inv = read(invPath);
  if (!inv.includes('getPlayerActionIds')) {
    inv = replaceOnce(
      inv,
      "const { Vec3 } = require('vec3')",
      "const { Vec3 } = require('vec3')\nconst { getPlayerActionIds } = require('../playerActionIds')",
      'inventory import getPlayerActionIds'
    );
    inv = replaceOnce(
      inv,
      `    const body = {
      status: 5,
      location: new Vec3(0, 0, 0),
      face: 5
    }`,
      `    const body = {
      status: getPlayerActionIds(bot).releaseUseItem,
      location: new Vec3(0, 0, 0),
      face: 5
    }`,
      'inventory deactivateItem'
    );
    writeIfChanged(invPath, inv);
  }

  // 6. lib/plugins/entities.js
  const entPath = path.join(mfRoot, 'lib', 'plugins', 'entities.js');
  let ent = read(entPath);
  if (!ent.includes('animationEventsWithoutSwings')) {
    ent = replaceOnce(
      ent,
      `const animationEvents = {
  0: 'entitySwingArm',
  1: 'entityHurt',
  2: 'entityWake',
  3: 'entityEat',
  4: 'entityCriticalEffect',
  5: 'entityMagicCriticalEffect'
}`,
      `const animationEvents = {
  0: 'entitySwingArm',
  1: 'entityHurt',
  2: 'entityWake',
  3: 'entityEat',
  4: 'entityCriticalEffect',
  5: 'entityMagicCriticalEffect'
}

const animationEventsWithoutSwings = {
  0: 'entityWake',
  1: 'entityCriticalEffect',
  2: 'entityMagicCriticalEffect'
}`,
      'entities animationEventsWithoutSwings'
    );
    ent = replaceOnce(
      ent,
      `  bot._client.on('animation', (packet) => {
    // animation
    const entity = fetchEntity(packet.entityId)
    const eventName = animationEvents[packet.animation]
    if (eventName) bot.emit(eventName, entity)
  })`,
      `  bot._client.on('animation', (packet) => {
    // animation
    const entity = fetchEntity(packet.entityId)
    const events = bot.supportFeature('animateWithoutSwings') ? animationEventsWithoutSwings : animationEvents
    const eventName = events[packet.animation]
    if (eventName) bot.emit(eventName, entity)
  })

  bot._client.on('swing_animation', (packet) => {
    bot.emit('entitySwingArm', fetchEntity(packet.entityId))
  })`,
      'entities swing_animation'
    );
    ent = replaceOnce(
      ent,
      `  bot._client.on('rel_entity_move', (packet) => {
    // entity relative move
    const entity = fetchEntity(packet.entityId)
    if (bot.supportFeature('fixedPointDelta')) {
      entity.position.translate(packet.dX / 32, packet.dY / 32, packet.dZ / 32)
    } else if (bot.supportFeature('fixedPointDelta128')) {
      entity.position.translate(packet.dX / (128 * 32), packet.dY / (128 * 32), packet.dZ / (128 * 32))
    }
    bot.emit('entityMoved', entity)
  })`,
      `  function entityDeltaSteps (packet) {
    if (packet.move) return packet.move.steps
    return [{ dX: packet.dX, dY: packet.dY, dZ: packet.dZ }]
  }

  function applyEntityDeltaSteps (entity, steps) {
    let scale = null
    if (bot.supportFeature('fixedPointDelta')) scale = 32
    else if (bot.supportFeature('fixedPointDelta128')) scale = 128 * 32
    if (scale === null) return
    for (const step of steps) {
      entity.position.translate(step.dX / scale, step.dY / scale, step.dZ / scale)
    }
  }

  bot._client.on('rel_entity_move', (packet) => {
    // entity relative move
    const entity = fetchEntity(packet.entityId)
    applyEntityDeltaSteps(entity, entityDeltaSteps(packet))
    bot.emit('entityMoved', entity)
  })`,
      'entities rel_entity_move entityDelta'
    );
    ent = replaceOnce(
      ent,
      `  bot._client.on('entity_move_look', (packet) => {
    // entity look and relative move
    const entity = fetchEntity(packet.entityId)
    if (bot.supportFeature('fixedPointDelta')) {
      entity.position.translate(packet.dX / 32, packet.dY / 32, packet.dZ / 32)
    } else if (bot.supportFeature('fixedPointDelta128')) {
      entity.position.translate(packet.dX / (128 * 32), packet.dY / (128 * 32), packet.dZ / (128 * 32))
    }
    entity.yaw = conv.fromNotchianYawByte(packet.yaw)`,
      `  bot._client.on('entity_move_look', (packet) => {
    // entity look and relative move
    const entity = fetchEntity(packet.entityId)
    applyEntityDeltaSteps(entity, entityDeltaSteps(packet))
    entity.yaw = conv.fromNotchianYawByte(packet.yaw)`,
      'entities entity_move_look entityDelta'
    );
    ent = replaceOnce(
      ent,
      `  bot._client.on('sync_entity_position', (packet) => {
    const entity = fetchEntity(packet.entityId)
    entity.position.set(packet.x, packet.y, packet.z)
    entity.velocity.set(packet.dx, packet.dy, packet.dz)
    entity.yaw = conv.fromNotchianYaw(packet.yaw)`,
      `  bot._client.on('sync_entity_position', (packet) => {
    const entity = fetchEntity(packet.entityId)
    if (packet.positionType === 'stepped' && Array.isArray(packet.steps)) {
      for (const step of packet.steps) {
        entity.position.set(step.x, step.y, step.z)
      }
    } else if (packet.positionType === 'linear') {
      entity.position.set(packet.x, packet.y, packet.z)
    } else {
      entity.position.set(packet.x, packet.y, packet.z)
      if (packet.dx !== undefined) entity.velocity.set(packet.dx, packet.dy, packet.dz)
    }
    entity.yaw = conv.fromNotchianYaw(packet.yaw)`,
      'entities sync_entity_position 26.3'
    );
    ent = replaceOnce(
      ent,
      `  function swingArm (arm = 'right', showHand = true) {
    const hand = arm === 'right' ? 0 : 1`,
      `  function swingArm (arm = 'right', showHand = true) {
    if (bot.supportFeature('swingUsesPunchPacket')) {
      bot._client.write('punch', {})
      return
    }
    const hand = arm === 'right' ? 0 : 1`,
      'entities swingUsesPunchPacket'
    );
    writeIfChanged(entPath, ent);
  }

  // 7. lib/plugins/physics.js (tick_end, 26.3 teleport_confirm + position-per-tick guard)
  const physPath = path.join(mfRoot, 'lib', 'plugins', 'physics.js');
  let phys = read(physPath);
  if (!phys.includes('sendsClientTickEndPacket')) {
    phys = replaceOnce(
      phys,
      `  function tickPhysics (now) {
    if (bot._client.state !== 'play') return // do nothing outside of the play state (e.g. server transfer configuration phase)
    if (!bot.entity?.position || !Number.isFinite(bot.entity.position.x)) return // entity not ready
    if (bot.blockAt(bot.entity.position) == null) return // check if chunk is unloaded
    if (bot.physicsEnabled && shouldUsePhysics) {
      physics.simulatePlayer(new PlayerState(bot, controlState), world).apply(bot)
      bot.emit('physicsTick')
      bot.emit('physicTick') // Deprecated, only exists to support old plugins. May be removed in the future
    }
    if (shouldUsePhysics) {
      updatePosition(now)
    }
  }`,
      `  const sendsTickEnd = bot.supportFeature('sendsClientTickEndPacket')
  let sentTeleportPositionThisTick = false

  function tickPhysics (now) {
    if (bot._client.state !== 'play') return // do nothing outside of the play state (e.g. server transfer configuration phase)
    const answeredTeleport = sentTeleportPositionThisTick
    sentTeleportPositionThisTick = false
    if (!bot.entity?.position || !Number.isFinite(bot.entity.position.x)) return // entity not ready
    if (bot.blockAt(bot.entity.position) != null) {
      if (bot.physicsEnabled && shouldUsePhysics) {
        physics.simulatePlayer(new PlayerState(bot, controlState), world).apply(bot)
        bot.emit('physicsTick')
        bot.emit('physicTick') // Deprecated, only exists to support old plugins. May be removed in the future
      }
      // 26.3 accepts at most one position-bearing packet per client tick before tick_end
      if (shouldUsePhysics && !(bot.supportFeature('teleportConfirmHasPosition') && answeredTeleport)) {
        updatePosition(now)
      }
    }
    if (sendsTickEnd) bot._client.write('tick_end', {})
  }`,
      'physics tick_end and position-per-tick'
    );
    phys = replaceOnce(
      phys,
      `    if (bot.supportFeature('teleportUsesOwnPacket')) {
      bot._client.write('teleport_confirm', { teleportId: packet.teleportId })
    }`,
      `    if (bot.supportFeature('teleportUsesOwnPacket')) {
      if (bot.supportFeature('teleportConfirmHasPosition')) {
        bot._client.write('teleport_confirm', {
          teleportId: packet.teleportId,
          x: pos.x,
          y: pos.y,
          z: pos.z,
          yRot: newYaw,
          xRot: newPitch
        })
      } else {
        bot._client.write('teleport_confirm', { teleportId: packet.teleportId })
      }
    }`,
      'physics teleport_confirm 26.3 position/rotation'
    );
    phys = replaceOnce(
      phys,
      `    sendPacketPositionAndLook(pos, newYaw, newPitch, bot.entity.onGround)

    shouldUsePhysics = true`,
      `    sendPacketPositionAndLook(pos, newYaw, newPitch, bot.entity.onGround)
    sentTeleportPositionThisTick = true

    shouldUsePhysics = true`,
      'physics sentTeleportPositionThisTick flag'
    );
    phys = replaceOnce(
      phys,
      `    bot._client.write('entity_action', {
      entityId: bot.entity.id,
      actionId: bot.supportFeature('entityActionUsesStringMapper') ? 'start_elytra_flying' : 8,
      jumpBoost: 0
    })`,
      `    const elytraAction = bot.supportFeature('teleportConfirmHasPosition') || bot.version === '26.1'
      ? 'start_fall_flying'
      : (bot.supportFeature('entityActionUsesStringMapper') ? 'start_elytra_flying' : 8)
    bot._client.write('entity_action', {
      entityId: bot.entity.id,
      actionId: elytraAction,
      jumpBoost: 0
    })`,
      'physics start_fall_flying'
    );
    writeIfChanged(physPath, phys);
  }
}

function applyPrismarinePhysics() {
  const ppRoot = path.join(NM, 'prismarine-physics');
  if (!exists(ppRoot)) return;

  const featuresPath = path.join(ppRoot, 'lib', 'features.json');
  if (!exists(featuresPath)) return;

  const features = JSON.parse(read(featuresPath));
  let changed = false;
  for (const feat of features) {
    if (
      (feat.name === 'proportionalLiquidGravity' || feat.name === 'climbUsingJump') &&
      Array.isArray(feat.versions) &&
      !feat.versions.includes('26.3')
    ) {
      feat.versions.push('26.3');
      changed = true;
    }
  }
  if (changed) {
    writeIfChanged(featuresPath, JSON.stringify(features, null, 2) + '\n');
  }
}

applyMinecraftData();
applyMinecraftProtocol();
applyPrismarineChunk();
applyMineflayer();
applyPrismarinePhysics();
console.log('[MINEAI] Applied Minecraft Java 26.3 (protocol 777) runtime & protocol support.');
