/* ==========================================================================
   Сериализация состояния мира: JSON + поддержка Map/Set, клонирование,
   быстрый хэш снапшота (SHA-1 через встроенный crypto).
   ========================================================================== */
'use strict';

const crypto = require('node:crypto');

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

module.exports = { stringify, parse, clone, sha1, mapReplacer, mapReviver };
