/**
 * @file settings.js
 * @description The settings the MCP server's compile and build tools use (roadmap R16, phase 4), read
 * without VS Code, each with the source it came from so every result can say which values it ran with.
 *
 * Sources, first match wins:
 *   1. an environment variable of the server process, named after the setting key: the key without its
 *      dots, camelCase split into words, upper-cased, joined by `_` (`tcToolkit.compiler.nodePath` →
 *      `TC_TOOLKIT_COMPILER_NODE_PATH`, `tcToolkit.mcp.allowXaeBuild` → `TC_TOOLKIT_MCP_ALLOW_XAE_BUILD`).
 *      An MCP client sets them in its server entry (`"env": {…}`);
 *   2. the setting's default, the same one package.json contributes (an empty compiler path means the
 *      bundled compiler; an empty Node path means discovery).
 *
 * VS Code's own settings are never read here: the server runs without VS Code, and reading its
 * settings files would guess at profiles, workspaces and remote hosts. Phase 5 puts the launcher's
 * `config.json` (written by the extension) in front of the environment as a third source; the
 * `source` strings are the only thing results show, so that change touches this module alone.
 *
 * An empty variable counts as unset. A blank one (only spaces) also falls back to the default, and its
 * source says so. A value that cannot be read as its type (a boolean that is not 1/0/true/false/on/off/
 * yes/no, a number that is not a number) falls back to the default and says so in its source — for the
 * XAE gate that means off. A path setting must be absolute (a Node path may also be a bare command name
 * found on PATH): a relative one is a `problem`, and the tools that read it refuse to run rather than
 * guess what it is relative to.
 *
 * Trust: these variables choose the executables a run starts (the compiler file and the Node that runs
 * it). That is no more than the client's server entry already chooses (its launch command), so whoever
 * can set one can set the other. But an agent that can edit a project-level client config (`.mcp.json`)
 * can also turn the XAE gate on through it; phase 5's `config.json`, written by the extension from the
 * user's VS Code setting, must take precedence over the environment for `tcToolkit.mcp.allowXaeBuild`.
 */

'use strict';

const path = require('path');
const { readXaeBuildSettings, XAE_BUILD_DEFAULTS } = require('../xaeBuildSettings');

/**
 * The settings the tools read, with their types and defaults.
 * `path`: an absolute path; `command`: an absolute path or a bare command name (looked up on PATH).
 * @type {Readonly<Record<string, {type: 'string'|'path'|'command'|'boolean'|'number', default: string|boolean|number}>>}
 */
const SETTINGS = Object.freeze({
    'tcToolkit.compiler.path': { type: 'path', default: '' },
    'tcToolkit.compiler.nodePath': { type: 'command', default: '' },
    'tcToolkit.mcp.allowXaeBuild': { type: 'boolean', default: false },
    'tcToolkit.xaeBuild.showWindow': { type: 'boolean', default: XAE_BUILD_DEFAULTS.showWindow },
    'tcToolkit.xaeBuild.configuration': { type: 'string', default: XAE_BUILD_DEFAULTS.configuration },
    'tcToolkit.xaeBuild.platform': { type: 'string', default: XAE_BUILD_DEFAULTS.platform },
    'tcToolkit.xaeBuild.timeoutMinutes': { type: 'number', default: XAE_BUILD_DEFAULTS.timeoutMinutes },
    'tcToolkit.xaeBuild.stallMinutes': { type: 'number', default: XAE_BUILD_DEFAULTS.stallMinutes },
    'tcToolkit.adsDll.nativeDllFolder': { type: 'path', default: '' }
});

/** The gate of `xae_build`. */
const ALLOW_XAE_BUILD = 'tcToolkit.mcp.allowXaeBuild';

/**
 * The environment variable that sets a key.
 * @param {string} key e.g. `tcToolkit.compiler.nodePath`.
 * @returns {string} e.g. `TC_TOOLKIT_COMPILER_NODE_PATH`.
 */
function envName(key) {
    return key.split('.').map(part => part.replace(/([a-z0-9])([A-Z])/g, '$1_$2')).join('_').toUpperCase();
}

const TRUE_WORDS = ['1', 'true', 'on', 'yes'];
const FALSE_WORDS = ['0', 'false', 'off', 'no'];

/**
 * @typedef {Object} SettingValue
 * @property {string|boolean|number} value
 * @property {string} source Where it came from, as results show it (`default`, `environment
 *   TC_TOOLKIT_…`, or `default (environment TC_TOOLKIT_… = "x" is not a boolean)`).
 * @property {boolean} fromDefault
 * @property {string} [problem] Why the value cannot be used (a relative path); the tools refuse.
 */

/**
 * Reads every setting.
 * @param {Object<string, string|undefined>} [env] The process environment (tests pass their own).
 * @param {{isAbsolute?: (p: string) => boolean}} [opts] The absolute-path test (default this platform's;
 *   tests pass `path.win32.isAbsolute`).
 * @returns {{get: (key: string) => any, value: (key: string) => SettingValue, sourceLine: (keys: string[]) => string,
 *   problems: (keys: string[]) => string[], xaeBuild: () => import('../xaeBuildSettings').XaeBuildSettings}}
 */
function readServerSettings(env = process.env, opts = {}) {
    const isAbsolute = opts.isAbsolute || path.isAbsolute;
    /** @type {Map<string, SettingValue>} */
    const values = new Map();
    for (const [key, spec] of Object.entries(SETTINGS)) {
        const name = envName(key);
        const raw = env[name];
        if (raw === undefined || raw === '') {
            values.set(key, { value: spec.default, source: 'default', fromDefault: true });
            continue;
        }
        if (raw.trim() === '') {
            values.set(key, { value: spec.default, source: `default (environment ${name} is blank)`, fromDefault: true });
            continue;
        }
        if (spec.type === 'string') {
            values.set(key, { value: raw, source: `environment ${name}`, fromDefault: false });
        } else if (spec.type === 'path' || spec.type === 'command') {
            const v = raw.trim();
            const bare = spec.type === 'command' && !/[\\/]/.test(v);
            /** @type {SettingValue} */
            const sv = { value: v, source: `environment ${name}`, fromDefault: false };
            if (!bare && !isAbsolute(v)) {
                sv.problem = `${key} must be an absolute path${spec.type === 'command' ? ' or a command name' : ''}; environment ${name} = "${raw}" is relative`;
            }
            values.set(key, sv);
        } else if (spec.type === 'boolean') {
            const w = raw.trim().toLowerCase();
            if (TRUE_WORDS.includes(w) || FALSE_WORDS.includes(w)) {
                values.set(key, { value: TRUE_WORDS.includes(w), source: `environment ${name}`, fromDefault: false });
            } else {
                values.set(key, { value: spec.default, source: `default (environment ${name} = "${raw}" is not a boolean)`, fromDefault: true });
            }
        } else {
            const n = Number(raw);
            if (raw.trim() !== '' && Number.isFinite(n)) {
                values.set(key, { value: n, source: `environment ${name}`, fromDefault: false });
            } else {
                values.set(key, { value: spec.default, source: `default (environment ${name} = "${raw}" is not a number)`, fromDefault: true });
            }
        }
    }
    /** @param {string} key */
    const value = (key) => {
        const v = values.get(key);
        if (!v) throw new Error(`unknown setting ${key}`);
        return v;
    };
    return {
        get: (key) => value(key).value,
        value,
        /**
         * One line naming each key's value and source, for a tool result.
         * @param {string[]} keys
         */
        sourceLine: (keys) => 'Settings (this server reads its environment variables, else the defaults; never VS Code\'s settings): '
            + keys.map((k) => {
                const v = value(k);
                const shown = v.value === '' ? '(empty)' : (typeof v.value === 'string' ? `"${v.value}"` : String(v.value));
                return `${k} = ${shown} [${v.source}]`;
            }).join('; ') + '.',
        /**
         * Why the values of these keys cannot be used (empty when they can).
         * @param {string[]} keys
         */
        problems: (keys) => keys.map(k => value(k).problem).filter((p) => !!p).map(String),
        // Clamped and checked as the extension reads them.
        xaeBuild: () => readXaeBuildSettings((k) => value(`tcToolkit.xaeBuild.${k}`).value)
    };
}

module.exports = { readServerSettings, envName, SETTINGS, ALLOW_XAE_BUILD };
