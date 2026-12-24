/* ==========================================================================
   Сериализация состояния мира: JSON + поддержка Map/Set, клонирование,
   быстрый хэш снапшота (SHA-1 через встроенный crypto), конверт снапшота
   с контрольной суммой и обратной совместимостью со старым форматом.
   ========================================================================== */
'use strict';

const crypto = require('node:crypto');

const SNAP_FORMAT = 'hex-galaxy-snapshot';
const SNAP_FORMAT_VERSION = 1;

function mapReplacer(key, value) {
  if (value instanceof Map) {
    const pairs = [];
    for (const entry of value) pairs.push([entry[0], entry[1]]);
    return { __map: pairs };
  }
  if (value instanceof Set) return { __set: Array.from(value) };
  return value;
}

function mapReviver(key, value) {
  if (value && typeof value === 'object') {
    if (Array.isArray(value.__map) && Object.keys(value).length === 1) return new Map(value.__map);
    if (Array.isArray(value.__set) && Object.keys(value).length === 1) return new Set(value.__set);
  }
  return value;
}

function stringify(obj) {
  return JSON.stringify(obj, mapReplacer);
}

function parse(text) {
  return JSON.parse(text, mapReviver);
}

function clone(obj) {
  return parse(stringify(obj));
}

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

/**
 * Конверт снапшота: {format, formatVersion, schema, sha1, world}.
 * sha1 считается по канонической JSON-строке мира (stringify), поэтому
 * повреждение файла или подмена любых данных ловится при восстановлении.
 */
function pack(world) {
  const body = stringify(world);
  return '{"format":"' + SNAP_FORMAT + '","formatVersion":' + SNAP_FORMAT_VERSION +
    ',"schema":' + JSON.stringify(world && world.schema != null ? world.schema : null) +
    ',"sha1":"' + sha1(body) + '","world":' + body + '}';
}

/**
 * Обратная операция к pack. Принимает и старый формат (просто мир без
 * конверта), если не передан opts.requireEnvelope (строгий режим).
 * Бросает Error с понятной причиной, если конверт/сумма битые.
 */
function unpack(text, opts) {
  const parsed = JSON.parse(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.format === SNAP_FORMAT) {
    if (typeof parsed.sha1 !== 'string' || !parsed.world || typeof parsed.world !== 'object') {
      throw new Error('конверт снапшота неполный');
    }
    if (sha1(stringify(parsed.world)) !== parsed.sha1) {
      throw new Error('контрольная сумма не совпадает');
    }
    return parsed.world;
  }
  if (opts && opts.requireEnvelope) throw new Error('старый формат снапшота без конверта');
  return parsed;
}

/** Максимальный размер текста снапшота (защита от гигантских/битых файлов). */
const MAX_SNAPSHOT_CHARS = 16 * 1024 * 1024;

module.exports = {
  stringify, parse, clone, sha1, mapReplacer, mapReviver,
  pack, unpack, SNAP_FORMAT, SNAP_FORMAT_VERSION, MAX_SNAPSHOT_CHARS
};
