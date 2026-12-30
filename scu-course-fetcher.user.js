// ==UserScript==
// @name         四川大学课程一键获取器
// @namespace    http://zhjw.scu.edu.cn/
// @version      2.1.0
// @description  获取四川大学教务系统返回的课程列表，分页校验后导出 CSV
// @author       ff66ccff && Gemini
// @match        http://zhjw.scu.edu.cn/*
// @match        https://zhjw.scu.edu.cn/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // 1. 安全检查：只在顶层窗口运行，防止iframe中重复出现按钮
    if (window.top !== window) {
        return;
    }

    // 2. 防止重复初始化
    if (window.scuCourseFetcherInitialized) {
        return;
    }
    window.scuCourseFetcherInitialized = true;

    const COURSE_PATH = '/student/courseSelect/freeCourse/courseList';
    const TIMEOUT_MS = 30000;
    const MAX_PAGES = 500;

    // 日志系统
    const log = {
        info: (msg, ...args) => console.log('[🎓 SCU课程获取器]', msg, ...args),
        error: (msg, ...args) => console.error('[🎓 SCU课程获取器]', msg, ...args),
        warn: (msg, ...args) => console.warn('[🎓 SCU课程获取器]', msg, ...args)
    };

    // UI: 显示通知
    function showNotification(message, type) {
        const colors = { success: '#187747', error: '#b33127' };
        const notification = document.createElement('div');
        notification.setAttribute('role', 'status');
        notification.style.cssText = `
            position: fixed; top: 30px; left: 50%; transform: translateX(-50%);
            padding: 12px 25px; background: ${colors[type]}; color: white;
            border-radius: 8px; box-shadow: 0 4px 15px rgba(0,0,0,0.2); z-index: 999999;
            font-size: 14px; font-weight: 500; pointer-events: none;
            transition: opacity 0.3s;
        `;
        notification.textContent = message;
        document.body.appendChild(notification);

        setTimeout(() => {
            notification.style.opacity = '0';
            setTimeout(() => notification.remove(), 300);
        }, 3000);
    }

    // UI: 创建悬浮按钮
    function createFloatingButton() {
        if (document.getElementById('scu-floating-btn')) return;

        const btn = document.createElement('button');
        btn.id = 'scu-floating-btn';
        btn.style.cssText = `
            position: fixed; bottom: 30px; right: 30px; width: 56px; height: 56px;
            border-radius: 50%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border: none; box-shadow: 0 4px 20px rgba(102, 126, 234, 0.4);
            cursor: pointer; z-index: 99999; display: flex; align-items: center; justify-content: center;
            font-size: 26px; transition: transform 0.2s;
        `;
        btn.type = 'button';
        btn.textContent = '🎓';
        btn.title = '打开课程获取器';
        btn.setAttribute('aria-label', '切换课程获取面板');
        btn.setAttribute('aria-expanded', 'false');

        let panel;
        function togglePanel() {
            if (!panel) panel = createPanel(togglePanel);
            const open = panel.style.display === 'none';
            panel.style.display = open ? 'block' : 'none';
            btn.setAttribute('aria-expanded', String(open));
            if (open) panel.querySelector('#close-panel').focus();
            else btn.focus();
        }
        btn.onclick = togglePanel;

        btn.onmouseenter = () => btn.style.transform = 'scale(1.1)';
        btn.onmouseleave = () => btn.style.transform = 'scale(1)';

        document.body.appendChild(btn);
    }

    // UI: 创建控制面板
    function createPanel(close) {
        const panel = document.createElement('div');
        panel.id = 'scu-crawler-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'SCU 选课助手');
        panel.style.cssText = `
            position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
            width: 380px; max-width: 94vw; max-height: 94vh; background: white; border-radius: 12px;
            box-shadow: 0 25px 50px rgba(0,0,0,0.25); z-index: 100000;
            font-family: system-ui, -apple-system, sans-serif; overflow: auto;
        `;

        panel.innerHTML = `
            <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 18px; color: white; display: flex; justify-content: space-between; align-items: center;">
                <h2 style="margin: 0; font-size: 18px;">🎓 SCU 选课助手</h2>
                <button type="button" id="close-panel" aria-label="关闭面板" style="cursor: pointer; color: white; background: none; border: none; font-size: 20px;">×</button>
            </div>
            <div style="padding: 20px;">
                <div id="status-box" role="status" style="padding: 12px; background: #f8f9fa; border-radius: 8px; margin-bottom: 15px; display: flex; align-items: center; gap: 10px;">
                    <span id="status-icon" aria-hidden="true" style="font-size: 20px;">⏳</span>
                    <div>
                        <div id="status-message" style="font-weight: 600; font-size: 14px; color: #333;">准备就绪</div>
                        <div id="course-count" style="color: #666; font-size: 12px;">等待指令...</div>
                    </div>
                </div>

                <button type="button" id="fetch-btn" style="width: 100%; padding: 12px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; border: none; border-radius: 8px; font-size: 15px; font-weight: 600; cursor: pointer; transition: opacity 0.2s;">
                    🚀 获取所有课程并导出 CSV
                </button>
            </div>
        `;

        panel.style.display = 'none';
        document.body.appendChild(panel);
        panel.querySelector('#close-panel').onclick = close;
        panel.onkeydown = event => {
            if (event.key === 'Escape') close();
        };

        // 只在面板内查找控件，避免与教务页面的同名元素冲突。
        const button = panel.querySelector('#fetch-btn');
        function status(message, icon, background, detail = '') {
            panel.querySelector('#status-icon').textContent = icon;
            panel.querySelector('#status-message').textContent = message;
            panel.querySelector('#status-box').style.background = background;
            panel.querySelector('#course-count').textContent = detail;
        }

        button.onclick = async () => {
            if (button.disabled) return;
            button.disabled = true;
            button.textContent = '🔄 处理中...';
            try {
                const { courses, confirmed } = await fetchCourses(page => {
                    status(`正在获取第 ${page} 页...`, '⏳', '#f8f9fa');
                });
                try {
                    exportToCSV(courses);
                } catch {
                    throw new CourseError('CSV 导出失败，请检查浏览器下载设置后重试');
                }
                const detail = confirmed ? '' : '（接口未提供分页信息，仅导出本次返回的数据）';
                status('已发起 CSV 下载', '✅', '#d4edda', `共 ${courses.length} 条数据${detail}`);
                showNotification(`已发起下载，共 ${courses.length} 条课程记录`, 'success');
                button.textContent = '🚀 再次获取';
            } catch (error) {
                const message = error instanceof CourseError ? error.message : '获取课程失败，请刷新页面后重试';
                log.error(message);
                status(message, '❌', '#f8d7da');
                showNotification(message, 'error');
                button.textContent = '❌ 重试';
            } finally {
                button.disabled = false;
            }
        };
        return panel;
    }

    // 只向界面和日志传递脚本生成的提示，不记录服务端正文或异常中的原始数据。
    class CourseError extends Error {}

    function requestPage(pageNum) {
        const form = new URLSearchParams({
            kkxsh: '', kch: '', kcm: '', skjs: '', xq: '0', jc: '0', kclbdm: '', vt: '', fj: '0',
            pageSize: '10000', pageNum: String(pageNum)
        });
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', window.location.origin + COURSE_PATH, true);
            xhr.timeout = TIMEOUT_MS;
            xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
            xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
            const fail = message => reject(new CourseError(`第 ${pageNum} 页${message}`));
            xhr.onload = () => {
                if (xhr.status === 200) resolve(xhr.responseText);
                else if (xhr.status === 401 || xhr.status === 403) fail('无访问权限，请检查登录状态');
                else fail(`请求失败（HTTP ${xhr.status}）`);
            };
            xhr.onerror = () => fail('网络连接失败，请重试');
            xhr.ontimeout = () => fail('请求超时，请重试');
            xhr.onabort = () => fail('请求已中止，请重试');
            xhr.send(form);
        });
    }

    function readCount(value) {
        if (value == null || value === '') return undefined;
        if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new CourseError('分页信息无效，已停止导出');
        }
        return value;
    }

    function isRecord(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function parsePage(text) {
        let result;
        try {
            result = JSON.parse(text);
        } catch {
            throw new CourseError(/^\s*</.test(text)
                ? '收到网页而非课程数据，请检查登录状态'
                : '课程数据不是有效的 JSON，请稍后重试');
        }
        const data = isRecord(result?.data) ? result.data : null;
        if (result?.success === false || data?.success === false) {
            throw new CourseError('教务系统未能返回课程，请检查登录状态和选课时间');
        }

        // 优先识别课程列表。旧版也接受自定义的顶层数组名，仅在唯一时沿用该兜底。
        let rows = [result, result?.data, data?.list, data?.rows, data?.data,
            result?.list, result?.rows].find(Array.isArray);
        if (!rows && isRecord(result)) {
            const arrays = Object.values(result).filter(Array.isArray);
            if (arrays.length === 1) rows = arrays[0];
        }
        if (!rows || !rows.every(row => isRecord(row) && Object.keys(row).length > 0)) {
            throw new CourseError('课程列表格式异常，已停止导出');
        }
        const hasNext = data?.hasNextPage ?? result?.hasNextPage;
        if (hasNext != null && typeof hasNext !== 'boolean') {
            throw new CourseError('分页标记无效，已停止导出');
        }
        return {
            rows, hasNext,
            total: readCount(data?.total ?? data?.totalCount ?? result?.total ?? result?.totalCount),
            pages: readCount(data?.pages ?? data?.totalPages ?? result?.pages ?? result?.totalPages),
            number: readCount(data?.pageNum ?? result?.pageNum)
        };
    }

    // 各个分页信号必须一致。只有第一响应没有任何信号时才按旧版单页处理。
    function hasMorePages(count, number, total, pages, hasNext) {
        if (pages > MAX_PAGES) throw new CourseError(`总页数超过 ${MAX_PAGES} 页安全上限`);
        const signals = [];
        if (total !== undefined) signals.push(count < total);
        if (pages !== undefined) signals.push(number < pages);
        if (hasNext != null) signals.push(hasNext);
        if (!signals.length && number > 1) throw new CourseError('后续分页信息缺失，已停止导出');
        if (count > total || number > pages || signals.some(value => value !== signals[0])) {
            throw new CourseError('课程数量与分页信息不一致，已停止导出');
        }
        return signals[0];
    }

    function checkRepeatedPage(rows, courses, pageStarts, number) {
        // 只索引页长和首行，遇到候选页再逐行核对，避免为所有课程常驻一份 JSON 副本。
        const key = JSON.stringify([rows.length, rows[0]]);
        const starts = pageStarts.get(key) || [];
        for (const start of starts) {
            if (rows.every((row, i) => JSON.stringify(row) === JSON.stringify(courses[start + i]))) {
                throw new CourseError(`第 ${number} 页重复，已停止导出`);
            }
        }
        starts.push(courses.length);
        pageStarts.set(key, starts);
    }

    async function fetchCourses(onProgress) {
        const courses = [];
        const pageStarts = new Map();
        let total, pages;
        for (let number = 1; number <= MAX_PAGES; number++) {
            onProgress(number);
            const page = parsePage(await requestPage(number));
            if (!page.rows.length) {
                throw new CourseError(number === 1 ? '未获取到课程，请检查登录状态和选课时间'
                    : `第 ${number} 页为空，课程不完整，已停止导出`);
            }

            // 有些接口只在第一页返回总数。后续页不能改变已经声明的范围。
            total = total ?? page.total;
            pages = pages ?? page.pages;
            if ((page.total !== undefined && page.total !== total) ||
                (page.pages !== undefined && page.pages !== pages) ||
                (page.number !== undefined && page.number !== number)) {
                throw new CourseError('分页信息发生变化，请重新获取');
            }
            const count = courses.length + page.rows.length;
            const more = hasMorePages(count, number, total, pages, page.hasNext);

            // 同一课程可能有多个课序，不按课程号去重。
            if (more || number > 1) checkRepeatedPage(page.rows, courses, pageStarts, number);
            for (const row of page.rows) courses.push(row);
            log.info(`第 ${number} 页收到 ${page.rows.length} 条，累计 ${count} 条`);
            if (!more) {
                const confirmed = more !== undefined;
                if (!confirmed) log.warn('接口未提供分页信息，只导出当前响应');
                return { courses, confirmed };
            }
        }
        throw new CourseError(`已达到 ${MAX_PAGES} 页安全上限，已停止导出`);
    }

    function csvCell(value) {
        if (value == null) return '""';
        if (typeof value !== 'string') {
            if (typeof value !== 'object') return '"' + value + '"';
            // 简单数组仍用逗号连接，对象保留 JSON 内容。
            value = Array.isArray(value) && !value.some(isRecord) ? value.join(',') : JSON.stringify(value);
        }
        // 表格软件可能将带引号的文本作为公式执行。保留带正负号的普通数字。
        if (/^\s*[=+\-@]/.test(value) && !/^[+-]\d+(?:\.\d+)?$/.test(value)) {
            value = "'" + value;
        }
        if (value.includes('"')) value = value.replace(/"/g, '""');
        return '"' + value + '"';
    }

    const hasOwn = Object.prototype.hasOwnProperty;
    function ownValue(record, key, fallback) {
        return hasOwn.call(record, key) ? record[key] : fallback;
    }

    function exportToCSV(data) {
        // 字段映射：数据库字段名 -> 中文标题
        const fieldMapping = {
            'id': 'ID',
            'zxjxjhh': '执行计划号',
            'kch': '课程号',
            'kxh': '课序号',
            'kcm': '课程名称',
            'xf': '学分',
            'xs': '学时',
            'kkxsh': '开课院系',
            'kkxsjc': '开课时间节次',
            'kslxdm': '考试类型代码',
            'kslxmc': '考试类型',
            'skjs': '授课教师',
            'bkskrl': '本科生选课量',
            'bkskyl': '本科生选课余量',
            'xkmsdm': '选课模式代码',
            'xkmssm': '选课模式说明',
            'xkkzdm': '选课控制代码',
            'xkkzsm': '选课控制说明',
            'xkkzh': '选课控制号',
            'xkxzsm': '选课限制说明',
            'kkxqh': '开课校区号',
            'kkxqm': '开课校区名',
            'sfxzxslx': '是否限制系所类型',
            'sfxzxsnj': '是否限制年级',
            'sfxzxsxs': '是否限制学生性别',
            'sfxzxxkc': '是否限制选修课程',
            'sfxzxdlx': '是否限制大类类型',
            'sfxzskyz': '是否限制使用院系',
            'xqm': '校区名',
            'jxlm': '教学楼名',
            'jasm': '教室名',
            'zcsm': '周次说明',
            'skzc': '上课周次',
            'skxq': '上课星期',
            'skjc': '上课节次',
            'cxjc': '重复节次',
            'sflbdm': '是否列表代码',
            'xkbz': '选课备注',
            'kclbdm': '课程类别代码',
            'kclbmc': '课程类别',
            'cxxkpdctf': '先选课程判断存',
            'yxxszxf': '应选学分总数',
            'zcxkpdctf': '重选课程判断存',
            'zkxh': '主课序号',
            'zkch': '主课程号',
            'yxkxqxk': '允许跨校系选课',
            'kclbdm2': '课程类别2代码',
            'kclbmc2': '课程类别2',
            'xmcjhc': '学分成绩含',
            'sjdd': '上课地点'
        };

        // 保留字段首次出现的顺序，避免 flatMap 为所有行额外创建一份扁平键数组。
        const fields = new Set();
        for (const row of data) {
            for (const key of Object.keys(row)) fields.add(key);
        }
        const keys = Array.from(fields);
        const headers = keys.map(key => ownValue(fieldMapping, key, key));
        const lines = [headers.map(csvCell).join(',')];
        for (const row of data) {
            lines.push(keys.map(key => csvCell(ownValue(row, key, ''))).join(','));
        }

        const blob = new Blob(['\uFEFF', lines.join('\n'), '\n'], { type: 'text/csv;charset=utf-8' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        try {
            link.href = url;
            link.download = `SCU_Courses_${new Date().toLocaleDateString().replace(/\//g, '-')}.csv`;
            document.body.appendChild(link);
            link.click();
        } finally {
            link.remove();
            // 给浏览器留出启动下载的时间。
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    }

    // 入口
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', createFloatingButton);
    } else {
        createFloatingButton();
    }

    log.info('插件加载完成');

})();

