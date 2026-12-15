import test from 'node:test'
import assert from 'node:assert/strict'
import { CN_REGIONS, CN_REGION_CODES, COUNTRIES, LOCATION_WHITELIST } from './locations.js'

test('国家码表覆盖全部 ISO 国家', () => {
  assert.equal(Object.keys(COUNTRIES).length, 249)
  assert.equal(COUNTRIES.IN, '印度')
  assert.equal(COUNTRIES.TR, '土耳其')
  assert.equal(COUNTRIES.BY, '白俄罗斯')
})

test('白名单包含全部地名表的值', () => {
  const names = [
    ...Object.values(CN_REGIONS),
    ...Object.values(CN_REGION_CODES),
    ...Object.values(COUNTRIES),
  ]
  for (const name of names) {
    assert.ok(LOCATION_WHITELIST.has(name), name)
  }
})
