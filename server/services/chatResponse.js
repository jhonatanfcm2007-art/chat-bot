import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

// Preserve the existing JSON exactly. Stream compression with backpressure so
// concurrent history downloads do not allocate another full compressed buffer.
export async function sendChatResponse(req, res, payload, log = console.info) {
    const entries = Object.entries(payload);
    function* serialize() {
        yield '{';
        for (let i = 0; i < entries.length; i++) {
            const [id, chat] = entries[i];
            yield `${i ? ',' : ''}${JSON.stringify(id)}:${JSON.stringify(chat)}`;
        }
        yield '}';
    }
    // Keep conditional requests for small responses without retaining a second
    // copy of the entire history when several clients connect at once.
    const smallChunks = [];
    let rawBytes = 0;
    let small = true;
    for (const chunk of serialize()) {
        rawBytes += Buffer.byteLength(chunk);
        if (rawBytes > 256 * 1024) {
            small = false;
            smallChunks.length = 0;
            rawBytes = 0;
            break;
        }
        smallChunks.push(chunk);
    }
    res.type('json');
    res.set('Cache-Control', 'private, no-cache');
    res.vary('Accept-Encoding');
    if (small) {
        const hash = createHash('sha256');
        for (const chunk of smallChunks) hash.update(chunk);
        res.set('ETag', `W/"${hash.digest('hex')}"`);
        if (req.fresh) return res.status(304).end();
    }
    const gzip = Boolean(req.get('Accept-Encoding')) && req.acceptsEncodings('gzip', 'identity') === 'gzip';
    if (gzip) res.set('Content-Encoding', 'gzip');
    else if (small) res.set('Content-Length', String(rawBytes));
    if (req.method === 'HEAD') return res.end();
    let sentBytes = 0;
    const counter = new Transform({ transform(chunk, encoding, done) {
        sentBytes += chunk.length;
        done(null, chunk);
    } });
    function* chunks() {
        for (const chunk of small ? smallChunks : serialize()) {
            const bytes = Buffer.from(chunk);
            if (!small) rawBytes += bytes.length;
            yield bytes;
        }
    }
    let complete = false;
    try {
        const source = Readable.from(chunks());
        await pipeline(...(gzip ? [source, createGzip({ level: 1 }), counter, res] : [source, counter, res]));
        complete = true;
    } catch (error) {
        if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    } finally {
        // Counts application body bytes, not TLS overhead or total Railway egress.
        log('[EGRESS chats]', JSON.stringify({ rawBytes, sentBytes, gzip, complete }));
    }
}
