const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const script = readFileSync(require.resolve('../scu-course-fetcher.user.js'), 'utf8');
const origin = 'https://zhjw.scu.edu.cn';

// Run the installed script through its buttons. Requests stay pending until the test replies.
function setup({ frame = false, loading = false } = {}) {
    const requests = [], downloads = [], logs = [], timers = [];
    const urls = new Map(), elements = new Map();
    const get = id => elements.get(id);
    const window = { location: { origin } };
    window.top = frame ? {} : window;

    function createElement(tag) {
        const children = new Map();
        return {
            tag, style: {}, textContent: '',
            set innerHTML(html) {
                for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
                    const child = createElement('child');
                    elements.set(id, child);
                    children.set('#' + id, child);
                }
            },
            querySelector(selector) {
                if (selector.startsWith('#')) return children.get(selector);
                if (!children.has(selector)) children.set(selector, createElement('child'));
                return children.get(selector);
            },
            setAttribute(name, value) { this[name] = value; },
            focus() {},
            remove() { elements.delete(this.id); },
            click() {
                if (tag === 'a') downloads.push({ name: this.download, blob: urls.get(this.href) });
                else if (!this.disabled) return this.onclick();
            }
        };
    }

    const document = {
        readyState: loading ? 'loading' : 'complete',
        addEventListener(event, callback) { this[event] = callback; },
        getElementById: get, createElement,
        head: { appendChild() {} },
        body: {
            appendChild(el) { if (el.id) elements.set(el.id, el); },
            removeChild(el) { el.remove(); }
        }
    };
    class Request {
        headers = {};
        open(method, url) { Object.assign(this, { method, url }); }
        setRequestHeader(key, value) { this.headers[key] = value; }
        send(body) { this.body = String(body); requests.push(this); }
    }
    const capture = (...args) => logs.push(args);
    const env = {
        window, document, Blob, URLSearchParams, XMLHttpRequest: Request,
        console: { log: capture, warn: capture, error: capture },
        URL: {
            createObjectURL(blob) { urls.set('blob:test', blob); return 'blob:test'; },
            revokeObjectURL(url) { urls.delete(url); }
        },
        setTimeout(callback) { timers.push(callback); }
    };
    function install() { runInNewContext(script, env); }
    install();
    if (loading) document.DOMContentLoaded();
    if (!frame) get('scu-floating-btn').click();

    return {
        get, install, requests, downloads, logs, timers, urls, env,
        start: () => get('fetch-btn').click(),
        async reply(value, status = 200) {
            const xhr = requests.at(-1);
            xhr.status = status;
            xhr.responseText = typeof value === 'string' ? value : JSON.stringify(value);
            xhr.onload();
            await new Promise(resolve => setImmediate(resolve));
        }
    };
}

async function csv(download) {
    assert.equal(download.blob.type, 'text/csv;charset=utf-8');
    return Buffer.from(await download.blob.arrayBuffer()).toString('utf8');
}

test('only initializes once in the top window and waits for a click', () => {
    assert.equal(setup({ frame: true }).get('scu-floating-btn'), undefined);
    const app = setup({ loading: true });
    app.install();
    assert.equal(app.logs.length, 1);
    app.get('close-panel').click();
    assert.equal(app.get('scu-crawler-panel').style.display, 'none');
    app.get('scu-floating-btn').click();
    assert.notEqual(app.get('scu-crawler-panel').style.display, 'none');
    assert.equal(app.requests.length, 0);
});

test('keeps the original POST, single-flight behavior, filename and CSV bytes', async () => {
    const app = setup();
    const done = app.start();
    app.start();
    assert.equal(app.requests.length, 1);
    const xhr = app.requests[0];
    assert.equal(xhr.method, 'POST');
    assert.equal(xhr.url, origin + '/student/courseSelect/freeCourse/courseList');
    assert.equal(xhr.headers['X-Requested-With'], 'XMLHttpRequest');
    assert.equal(xhr.headers['Content-Type'], 'application/x-www-form-urlencoded; charset=UTF-8');
    assert.equal(xhr.body, 'kkxsh=&kch=&kcm=&skjs=&xq=0&jc=0&kclbdm=&vt=&fj=0&pageSize=10000&pageNum=1');
    await app.reply([{ kcm: 'A,"课"\nB', xf: 0 }, { kcm: null, extra: false }]);
    await done;
    assert.equal(app.downloads.length, 1);
    assert.match(app.downloads[0].name, /^SCU_Courses_[^/]+\.csv$/);
    assert.equal(await csv(app.downloads[0]), '\uFEFF"课程名称","学分","extra"\n"A,""课""\nB","0",""\n"","","false"\n');
});

test('accepts legacy envelopes and nested lists without fetching speculative pages', async () => {
    const rows = [{ kch: '001' }];
    for (const value of [{ data: rows }, { list: rows }, { rows }, { courses: rows },
        { data: { list: rows }, warnings: ['note'] }, { data: { rows } }]) {
        const app = setup();
        app.start();
        await app.reply(value);
        assert.equal(app.requests.length, 1);
        assert.equal(await csv(app.downloads[0]), '\uFEFF"课程号"\n"001"\n');
    }
});

test('follows declared totals sequentially, including a server-capped page and a short last page', async () => {
    const app = setup();
    app.start();
    await app.reply({ data: { total: '3', list: [{ kch: 'A' }, { kch: 'B' }] } });
    assert.equal(app.downloads.length, 0);
    assert.equal(app.requests.length, 2);
    assert.equal(app.requests[1].body, app.requests[0].body.replace('pageNum=1', 'pageNum=2'));
    await app.reply({ data: { list: [{ kch: 'C', xf: 2 }] } });
    assert.equal(app.requests.length, 2);
    assert.equal(await csv(app.downloads[0]), '\uFEFF"课程号","学分"\n"A",""\n"B",""\n"C","2"\n');
});

test('uses page counts when no row total is available', async () => {
    const app = setup();
    app.start();
    await app.reply({ pages: 2, rows: [{ id: 1 }] });
    await app.reply({ pages: 2, rows: [{ id: 2 }] });
    assert.equal(app.requests.length, 2);
    assert.equal(await csv(app.downloads[0]), '\uFEFF"ID"\n"1"\n"2"\n');
});

test('never exports partial results on repeated, empty, inconsistent or failed pages', async () => {
    for (const next of [{ rows: [{ id: 1 }] }, { rows: [] }, { total: 3, rows: [{ id: 2 }] }, 'invalid']) {
        const app = setup();
        app.start();
        await app.reply({ total: 2, rows: [{ id: 1 }] });
        assert.equal(app.requests.length, 2);
        await app.reply(next);
        assert.equal(app.requests.length, 2);
        assert.equal(app.downloads.length, 0);
        assert.match(app.get('fetch-btn').textContent, /重试/);
    }
});

test('rejects invalid rows, empty results, login pages and API failures without logging payloads', async () => {
    for (const value of [null, { data: [], note: 'PRIVATE' }, [null], [{}], ['PRIVATE'],
        { success: false, rows: [{ id: 'PRIVATE' }] }, '<html>PRIVATE</html>', 'PRIVATE']) {
        const app = setup();
        app.start();
        await app.reply(value);
        assert.equal(app.downloads.length, 0);
        assert.match(app.get('fetch-btn').textContent, /重试/);
        assert.doesNotMatch(JSON.stringify(app.logs), /PRIVATE/);
    }
});

test('always unlocks after network failures, timeouts, aborts and HTTP errors', async () => {
    for (const event of ['error', 'timeout', 'abort', 403, 503]) {
        const app = setup();
        const done = app.start();
        const xhr = app.requests[0];
        assert.ok(xhr.timeout > 0);
        assert.equal(app.get('fetch-btn').disabled, true);
        if (typeof event === 'number') await app.reply('PRIVATE', event);
        else xhr['on' + event]();
        await done;
        assert.match(app.get('fetch-btn').textContent, /重试/);
        app.start();
        await app.reply([{ id: 1 }]);
        assert.equal(app.downloads.length, 1);
    }
});

test('a new attempt clears the previous count and old timers cannot change its state', async () => {
    const app = setup();
    app.start();
    await app.reply([{ id: 42 }]);
    app.start();
    for (const callback of app.timers) callback();
    assert.equal(app.urls.size, 0);
    assert.match(app.get('fetch-btn').textContent, /处理中/);
    await app.reply([], 500);
    assert.doesNotMatch(app.get('course-count').textContent, /共 1/);
});

test('escapes header quotes and formula-like strings, preserving numbers and own fields', async () => {
    const app = setup();
    app.start();
    await app.reply([{ 'a"b': '"', '=name': ' \t=1+2', constructor: '@text', n: -3 },
        { n: '-1.5', other: '+text' }]);
    assert.equal(await csv(app.downloads[0]),
        '\uFEFF"a""b","\'=name","constructor","n","other"\n"""","\' \t=1+2","\'@text","-3",""\n"","","","-1.5","\'+text"\n');
});

test('a download failure is not a parse error and releases the temporary URL', async () => {
    const app = setup();
    const create = app.env.document.createElement;
    app.env.document.createElement = tag => {
        const el = create(tag);
        if (tag === 'a') el.click = () => { throw new Error('PRIVATE'); };
        return el;
    };
    app.start();
    await app.reply([{ id: 1 }]);
    for (const callback of app.timers) callback();
    assert.equal(app.urls.size, 0);
    assert.match(JSON.stringify(app.logs), /下载|导出/);
    assert.doesNotMatch(JSON.stringify(app.logs), /PRIVATE|JSON/);
    assert.match(app.get('fetch-btn').textContent, /重试/);
});

test('follows an explicit next-page flag but rejects contradictory pagination signals', async () => {
    const app = setup();
    app.start();
    await app.reply({ data: { list: [{ kch: 'A', kxh: 1 }], hasNextPage: true } });
    assert.equal(app.requests.length, 2);
    await app.reply({ list: [{ kch: 'A', kxh: 2 }], hasNextPage: false });
    assert.equal(await csv(app.downloads[0]), '\uFEFF"课程号","课序号"\n"A","1"\n"A","2"\n');

    for (const meta of [{ total: 2, hasNextPage: false }, { total: 1, pages: 2 },
        { totalCount: -1 }, { total: 0 }, { pageNum: 2 }, { totalPages: 501 }]) {
        const bad = setup();
        bad.start();
        await bad.reply({ ...meta, rows: [{ kch: 'A' }] });
        assert.equal(bad.downloads.length, 0);
        assert.equal(bad.requests.length, 1);
        assert.match(bad.get('fetch-btn').textContent, /重试/);
    }
});

test('handles a full 10,000-row response without a speculative request or a lost final column', async () => {
    const app = setup();
    app.start();
    const rows = Array.from({ length: 10000 }, (_, id) => ({ id, kcm: '中文' }));
    rows.at(-1).xkbz = '末行';
    await app.reply(rows);
    assert.equal(app.requests.length, 1);
    assert.match(app.get('course-count').textContent, /未提供分页/);
    const lines = (await csv(app.downloads[0])).trimEnd().split('\n');
    assert.equal(lines.length, 10001);
    assert.equal(lines.at(-1), '"9999","中文","末行"');
});

test('preserves structured field data and protects cells produced by array conversion', async () => {
    const app = setup();
    app.start();
    await app.reply([{ room: { name: 'A' }, names: ['张', '李'], note: ['=1+2'] }]);
    assert.equal(await csv(app.downloads[0]),
        '\uFEFF"room","names","note"\n"{""name"":""A""}","张,李","\'=1+2"\n');
});

test('synchronous request failures release the button without logging exception text', async () => {
    const app = setup();
    app.env.XMLHttpRequest.prototype.send = () => { throw new Error('PRIVATE'); };
    await app.start();
    assert.equal(app.get('fetch-btn').disabled, false);
    assert.match(app.get('fetch-btn').textContent, /重试/);
    assert.doesNotMatch(JSON.stringify(app.logs), /PRIVATE/);
});

test('checks whole pages across a cycle, without treating a shared first row as a duplicate page', async () => {
    const first = [{ kch: 'A' }, { kch: 'B' }];
    const second = [{ kch: 'A' }, { kch: 'C' }];
    const app = setup();
    app.start();
    await app.reply({ totalCount: 6, totalPages: 3, pageNum: 1, rows: first });
    await app.reply({ pageNum: 2, rows: second });
    assert.equal(app.requests.length, 3);
    await app.reply({ pageNum: 3, rows: first });
    assert.match(app.get('status-message').textContent, /第 3 页重复/);
    assert.equal(app.downloads.length, 0);
});

test('does not export ambiguous data or an incomplete sequence of next-page flags', async () => {
    const app = setup();
    app.start();
    await app.reply({ one: [{ id: 1 }], two: [{ id: 2 }] });
    assert.match(app.get('fetch-btn').textContent, /重试/);
    app.start();
    await app.reply({ rows: [{ id: 1 }], hasNextPage: true });
    await app.reply({ rows: [{ id: 2 }] });
    assert.match(app.get('status-message').textContent, /分页信息缺失/);
    assert.equal(app.downloads.length, 0);
});

test('a continuous next-page signal stops at the safety limit without exporting', async () => {
    const app = setup();
    app.start();
    for (let id = 1; id <= 500; id++) {
        await app.reply({ hasNextPage: true, rows: [{ id }] });
    }
    assert.equal(app.requests.length, 500);
    assert.match(app.get('status-message').textContent, /上限/);
    assert.equal(app.downloads.length, 0);
});
