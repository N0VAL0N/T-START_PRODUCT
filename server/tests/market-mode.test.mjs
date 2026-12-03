// Клиентские рыночные запросы обязаны передавать выбранный контур на сервер:
// иначе режим «Песочница» и «Реальный счёт» снова начнут читать один и тот же API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchQuotes, fetchRisk, fetchShares } from '../../src/services/invest.js';
import { fetchCandles } from '../../src/api/invest/candles.js';

function captureFetch() {
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return {
      ok: true,
      json: async () => ({ quotes: [], risks: [], shares: [], candles: [] }),
    };
  };
  return {
    urls,
    restore: () => { globalThis.fetch = originalFetch; },
  };
}

test('котировки, риск и справочник передают market=real', async () => {
  const capture = captureFetch();
  try {
    await fetchQuotes(['SBER'], 'real');
    await fetchRisk(['SBER'], 'real');
    await fetchShares('real');
    assert.equal(capture.urls.length, 3);
    for (const url of capture.urls) {
      assert.equal(new URL(url, 'http://localhost').searchParams.get('market'), 'real');
    }
  } finally {
    capture.restore();
  }
});

test('свечи передают market=real и UID', async () => {
  const capture = captureFetch();
  try {
    await fetchCandles('TCNY', 'month', 'uid-tcny', 'real');
    const url = new URL(capture.urls[0], 'http://localhost');
    assert.equal(url.searchParams.get('market'), 'real');
    assert.equal(url.searchParams.get('instrumentId'), 'uid-tcny');
  } finally {
    capture.restore();
  }
});

test('без явного market клиент остаётся в песочнице', async () => {
  const capture = captureFetch();
  try {
    await fetchQuotes(['SBER']);
    const url = new URL(capture.urls[0], 'http://localhost');
    assert.equal(url.searchParams.get('market'), 'sandbox');
  } finally {
    capture.restore();
  }
});