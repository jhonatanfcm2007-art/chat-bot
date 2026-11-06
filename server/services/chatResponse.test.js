import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { sendChatResponse } from './chatResponse.js';

test('history survives compression, conditional requests and unsupported encodings', async t => {
    const payload = Object.fromEntries(Array.from({ length: 60 }, (_, chat) => [String(chat), { messages: Array.from({ length: 30 }, (_, i) => ({ id: i, body: 'Dirección: Sabá, Colón. Pedido confirmado 😊 '.repeat(8) })) }]));
    const original = JSON.stringify(payload);
    const metrics = [];
    const app = express();
    app.get('/api/chats', (req, res, next) => sendChatResponse(req, res, req.query.small ? { a: payload[0] } : payload, (...args) => metrics.push(args)).catch(next));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => server.close());
    const request = (headers, path = '/api/chats') => new Promise((resolve, reject) => {
        http.get({ hostname: '127.0.0.1', port: server.address().port, path, headers }, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
    const plain = await request({ 'Accept-Encoding': 'identity' });
    assert.equal(plain.body.toString(), original);
    const zipped = await request({ 'Accept-Encoding': 'gzip' });
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.equal(gunzipSync(zipped.body).toString(), original);
    assert.ok(zipped.body.length < plain.body.length / 2);
    assert.equal(plain.headers['content-length'], undefined);
    const small = await request({}, '/api/chats?small=1');
    const cached = await request({ 'If-None-Match': small.headers.etag }, '/api/chats?small=1');
    assert.equal(cached.status, 304);
    assert.equal(cached.body.length, 0);
    const refused = await request({ 'Accept-Encoding': 'gzip;q=0, identity' });
    assert.equal(refused.headers['content-encoding'], undefined);
    assert.equal(refused.body.toString(), original);
    assert.equal(JSON.stringify(payload), original);
    console.log(JSON.stringify({ fixtureRawBytes: plain.body.length, fixtureGzipBytes: zipped.body.length, reductionPercent: +(100 * (1 - zipped.body.length / plain.body.length)).toFixed(2) }));
    assert.ok(metrics.length >= 3);
});
