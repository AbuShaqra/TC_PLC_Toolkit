/**
 * @file settings.js
 * @description The settings the MCP server's compile and build tools use (roadmap R16, phase 4), read
 * without VS Code, each with the source it came from so every result can say which values it ran with.
 *
 * Sources, first match wins:
 *   1. the launcher's `config.json` (`core/mcpConfig`), written by the extension from the user's VS Code
 *      settings on activation and on every change. It holds the XAE gate always and every other key only
 *      when the user set it in VS Code, so a key left at its default there does not hide (2);
 *   2. an environment variable of the server process, named after the setting key: the key without its
 *      dots, camelCase split into words, upper-cased, joined by `_` (`tcToolkit.compiler.nodePath` →
 *      `TC_TOOLKIT_COMPILER_NODE_PATH`, `tcToolkit.mcp.allowXaeBuild` → `TC_TOOLKIT_MCP_ALLOW_XAE_BUILD`).
 *      An MCP client sets them in its server entry (`"env": {…}`);
 *   3. the setting's default, the same one package.json contributes (an empty compiler path means the
 *      bundled compiler; an empty Node path means discovery).
 *
 * **The XAE gate is the exception.** Once a `config.json` file exists — in ANY state: valid, broken
 * JSON, another format, no install — `tcToolkit.mcp.allowXaeBuild` is on only when a valid config
 * holds the JSON value `true` (not a string such as "yes"); everything else is off, and the
 * environment is ignored for it: an agent that can edit a project-level client config (`.mcp.json`)
 * can set the server's environment, but not the user's VS Code settings (the extension reads the gate
 * from the user scope only). Only with no `config.json` file at all (no VS Code window with this TC
 * Toolkit has started on this machine) does the environment decide, as in phase 4.
 *
 * **The XAE confirmation** `tcToolkit.mcp.confirmXaeBuild` follows the same rule, in the safe direction:
 * once a `config.json` file exists it is on unless a valid config holds the JSON value `false`, and the
 * environment can only turn it on (a `TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD=0` is ignored, a `=1` asks even
 * when the user turned it off). With no `config.json` file the environment decides.
 *
 * Limits of that protection: `TC_TOOLKIT_MCP_DIR` (an environment variable, so also settable from a
 * `.mcp.json`) moves the whole shared folder — config.json, but also the unsaved-edit state and the XAE
 * locks — so pointing it at an empty folder turns those protections off too; and whoever can write
 * `~/.tc-toolkit/mcp` controls the JavaScript the launcher runs (`installPath`). That folder is the
 * user's to protect, like the client configs themselves.
 *
 * VS Code's settings files are never read here: the server runs without VS Code, and reading them
 * would guess at profiles, workspaces and remote hosts. The `source` strings are the only thing results
 * show, and `sourceLine` names the window whose settings `config.json` carries.
 *
 * An empty variable counts as unset. A blank one (only spaces) also falls back to the default, and its
 * source says so. A value that cannot be read as its type (a boolean that is not 1/0/true/false/on/off/
 * yes/no, a number that is not a number) falls back to the default and says so in its source — for the
 * XAE gate that means off. A path setting must be absolute (a Node path may also be a bare command name
 * found on PATH): a relative one is a `problem`, and the tools that read it refuse to run rather than
 * guess what it is relative to. The same rules hold for a value from `config.json`.
 *
 * Trust: these values choose the executables a run starts (the compiler file and the Node that runs
 * it). That is no more than the client's server entry already chooses (its launch command), so whoever
 * can set one can set the other.
 */

'use strict';

const path = require('path');
const { readXaeBuildSettings, XAE_BUILD_DEFAULTS } = require('../xaeBuildSettings');
const { describeConfigOrigin } = require('../core/mcpConfig');

/**
 * The settings the tools read, with their types and defaults.
 * `path`: an absolute path; `command`: an absolute path or a bare command name (looked up on PATH);
 * `stringList`: an array of strings (`;`-separated in the environment, a JSON array in config.json).
 * @type {Readonly<Record<string, {type: 'string'|'path'|'command'|'boolean'|'number'|'stringList', default: string|boolean|number|string[]}>>}
 */
const SETTINGS = Object.freeze({
    'tcToolkit.compiler.path': { type: 'path', default: '' },
    'tcToolkit.compiler.nodePath': { type: 'command', default: '' },
    'tcToolkit.compiler.gppPath': { type: 'path', default: '' },
    'tcToolkit.mcp.allowXaeBuild': { type: 'boolean', default: false },
    'tcToolkit.mcp.confirmXaeBuild': { type: 'boolean', default: true },
    'tcToolkit.mcp.allowTestRun': { type: 'boolean', default: false },
    'tcToolkit.tests.gppPath': { type: 'path', default: '' },
    'tcToolkit.tests.timeoutMs': { type: 'number', default: 30000 },
    'tcToolkit.tests.libraryStubs': { type: 'string', default: 'download' },
    'tcToolkit.tests.libraryStubsFolder': { type: 'path', default: '' },
    'tcToolkit.libraries.managedLibrariesPath': { type: 'path', default: '' },
    'tcToolkit.libraries.repositoryFolders': { type: 'stringList', default: [] },
    'tcToolkit.libraries.tcpkgPath': { type: 'path', default: '' },
    'tcToolkit.libraries.tcpkgInstallArgs': { type: 'stringList', default: ['-y'] },
    'tcToolkit.xaeBuild.showWindow': { type: 'boolean', default: XAE_BUILD_DEFAULTS.showWindow },
    'tcToolkit.xaeBuild.configuration': { type: 'string', default: XAE_BUILD_DEFAULTS.configuration },
    'tcToolkit.xaeBuild.platform': { type: 'string', default: XAE_BUILD_DEFAULTS.platform },
    'tcToolkit.xaeBuild.timeoutMinutes': { type: 'number', default: XAE_BUILD_DEFAULTS.timeoutMinutes },
    'tcToolkit.xaeBuild.stallMinutes': { type: 'number', default: XAE_BUILD_DEFAULTS.stallMinutes },
    'tcToolkit.adsDll.nativeDllFolder': { type: 'path', default: '' }
});

/** The gate of `xae_build`. */
const ALLOW_XAE_BUILD = 'tcToolkit.mcp.allowXaeBuild';

/** Whether `xae_build` asks the user to confirm each run (where the client can ask). */
const CONFIRM_XAE_BUILD = 'tcToolkit.mcp.confirmXaeBuild';

/** The gate of `run_tests`: it executes generated code locally with g++. */
const ALLOW_TEST_RUN = 'tcToolkit.mcp.allowTestRun';

/**
 * The settings only the user's VS Code settings may loosen, each with its safe value: recorded in
 * `config.json` from the user (global) scope alone, and the safe value whenever that scope does not
 * hold the other one (`core/mcpConfig.settingsForConfig`).
 * @type {Readonly<Record<string, boolean>>}
 */
const USER_SCOPE_SETTINGS = Object.freeze({
    [ALLOW_XAE_BUILD]: false, [CONFIRM_XAE_BUILD]: true, [ALLOW_TEST_RUN]: false
});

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
 * @property {string|boolean|number|string[]} value
 * @property {string} source Where it came from, as results show it (`default`, `VS Code (config.json)`, `environment
 *   TC_TOOLKIT_…`, or `default (environment TC_TOOLKIT_… = "x" is not a boolean)`).
 * @property {boolean} fromDefault
 * @property {string} [problem] Why the value cannot be used (a relative path); the tools refuse.
 */

/**
 * Reads one raw value as its setting's type.
 * @param {string} key
 * @param {{type: string, default: string|boolean|number|string[]}} spec
 * @param {unknown} raw A string (environment) or a JSON value (`config.json`).
 * @param {string} label The source, e.g. `environment TC_TOOLKIT_…` or `VS Code`.
 * @param {(p: string) => boolean} isAbsolute
 * @returns {SettingValue}
 */
function parseValue(key, spec, raw, label, isAbsolute) {
    const shown = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const str = typeof raw === 'string' ? raw : (typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : null);
    if (str !== null && str.trim() === '' && str !== '') {
        return { value: spec.default, source: `default (${label} is blank)`, fromDefault: true };
    }
    if (spec.type === 'stringList') {
        const parts = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(';') : null);
        if (parts === null) return { value: spec.default, source: `default (${label} = ${shown} is not a list)`, fromDefault: true };
        const values = parts.map((part) => String(part || '').trim()).filter(Boolean);
        return { value: values, source: label, fromDefault: false };
    }
    if (spec.type === 'string') {
        if (typeof raw !== 'string') return { value: spec.default, source: `default (${label} = ${shown} is not text)`, fromDefault: true };
        return { value: raw, source: label, fromDefault: false };
    }
    if (spec.type === 'path' || spec.type === 'command') {
        if (typeof raw !== 'string') return { value: spec.default, source: `default (${label} = ${shown} is not a path)`, fromDefault: true };
        const v = raw.trim();
        // VS Code stores an empty path for "not set": that is the default, not a problem.
        if (v === '') return { value: spec.default, source: label, fromDefault: true };
        const bare = spec.type === 'command' && !/[\\/]/.test(v);
        /** @type {SettingValue} */
        const sv = { value: v, source: label, fromDefault: false };
        if (!bare && !isAbsolute(v)) {
            sv.problem = `${key} must be an absolute path${spec.type === 'command' ? ' or a command name' : ''}; ${label} = "${raw}" is relative`;
        }
        return sv;
    }
    if (spec.type === 'boolean') {
        if (typeof raw === 'boolean') return { value: raw, source: label, fromDefault: false };
        const w = (str || '').trim().toLowerCase();
        if (str !== null && (TRUE_WORDS.includes(w) || FALSE_WORDS.includes(w))) return { value: TRUE_WORDS.includes(w), source: label, fromDefault: false };
        return { value: spec.default, source: `default (${label} = ${typeof raw === 'string' ? `"${raw}"` : shown} is not a boolean)`, fromDefault: true };
    }
    const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
    if (Number.isFinite(n)) return { value: n, source: label, fromDefault: false };
    return { value: spec.default, source: `default (${label} = ${typeof raw === 'string' ? `"${raw}"` : shown} is not a number)`, fromDefault: true };
}

/**
 * Reads every setting.
 * @param {Object<string, string|undefined>} [env] The process environment (tests pass their own).
 * @param {{isAbsolute?: (p: string) => boolean, config?: import('../core/mcpConfig').McpConfig|null, configProblem?: string,
 *   configPresent?: boolean}} [opts] The absolute-path test (default this platform's; tests pass
 *   `path.win32.isAbsolute`), the launcher's `config.json` (`core/mcpConfig.readMcpConfig`; absent or
 *   null: none usable) with why it could not be used, and whether a config.json FILE exists at all
 *   (default: when `config` or `configProblem` is given) — which alone closes the XAE gate to the environment.
 * @returns {{get: (key: string) => any, value: (key: string) => SettingValue, sourceLine: (keys: string[]) => string,
 *   problems: (keys: string[]) => string[], xaeBuild: () => import('../xaeBuildSettings').XaeBuildSettings, origin: string}}
 */
function readServerSettings(env = process.env, opts = {}) {
    const isAbsolute = opts.isAbsolute || path.isAbsolute;
    const config = opts.config || null;
    const present = opts.configPresent === undefined ? !!(config || opts.configProblem) : !!opts.configPresent;
    const fromConfig = config && config.settings && typeof config.settings === 'object' ? config.settings : null;
    /** @type {Map<string, SettingValue>} */
    const values = new Map();
    for (const [key, spec] of Object.entries(SETTINGS)) {
        const name = envName(key);
        if ((key === ALLOW_XAE_BUILD || key === ALLOW_TEST_RUN) && present) {
            // Once a config.json file exists, each gate is VS Code's alone: on only for a valid config's JSON true.
            const ignored = env[name] !== undefined && env[name] !== '' ? `; environment ${name} ignored` : '';
            const has = !!fromConfig && Object.prototype.hasOwnProperty.call(fromConfig, key);
            const raw = has ? /** @type {any} */ (fromConfig)[key] : undefined;
            if (raw === true || raw === false) {
                values.set(key, { value: raw, source: `VS Code (config.json)${ignored}`, fromDefault: false });
            } else {
                const why = !config ? 'config.json cannot be used' : (has ? `config.json holds ${JSON.stringify(raw)}, not true or false` : 'config.json holds no value');
                values.set(key, { value: false, source: `default (${why}${ignored})`, fromDefault: true });
            }
            continue;
        }
        if (key === CONFIRM_XAE_BUILD && present) {
            // Once a config.json file exists, only VS Code's user settings turn the confirmation off; the
            // environment may only turn it on.
            const has = !!fromConfig && Object.prototype.hasOwnProperty.call(fromConfig, key);
            const raw = has ? /** @type {any} */ (fromConfig)[key] : undefined;
            const envRaw = env[name];
            const envSet = envRaw !== undefined && envRaw !== '';
            const envOn = envSet && TRUE_WORDS.includes(String(envRaw).trim().toLowerCase());
            if (raw === false && envOn) {
                values.set(key, { value: true, source: `environment ${name} (it can only turn this on; config.json holds false)`, fromDefault: false });
            } else if (raw === true || raw === false) {
                values.set(key, { value: raw, source: `VS Code (config.json)${envSet ? `; environment ${name} ignored` : ''}`, fromDefault: false });
            } else {
                const why = !config ? 'config.json cannot be used' : (has ? `config.json holds ${JSON.stringify(raw)}, not true or false` : 'config.json holds no value');
                values.set(key, { value: true, source: `default (${why}${envSet ? `; environment ${name} ignored` : ''})`, fromDefault: true });
            }
            continue;
        }
        if (fromConfig && Object.prototype.hasOwnProperty.call(fromConfig, key)) {
            values.set(key, parseValue(key, spec, fromConfig[key], 'VS Code (config.json)', isAbsolute));
            continue;
        }
        const raw = env[name];
        if (raw === undefined || raw === '') {
            values.set(key, { value: spec.default, source: 'default', fromDefault: true });
            continue;
        }
        values.set(key, parseValue(key, spec, raw, `environment ${name}`, isAbsolute));
    }
    const origin = config
        ? `TC Toolkit's config.json, written by ${describeConfigOrigin(config)}`
        : `no TC Toolkit config.json${opts.configProblem ? ` (${opts.configProblem})` : ' (no VS Code window with TC Toolkit has written one)'}`;
    /** @param {string} key */
    const value = (key) => {
        const v = values.get(key);
        if (!v) throw new Error(`unknown setting ${key}`);
        return v;
    };
    return {
        get: (key) => value(key).value,
        value,
        origin,
        /**
         * One line naming where the settings come from, then each key's value and source, for a tool result.
         * @param {string[]} keys
         */
        sourceLine: (keys) => `Settings (from ${origin}; else this server's environment variables; else the defaults): `
            + keys.map((k) => {
                const v = value(k);
                const shown = Array.isArray(v.value)
                    ? (v.value.length > 0 ? v.value.join('; ') : '(empty)')
                    : v.value === '' ? '(empty)' : (typeof v.value === 'string' ? `"${v.value}"` : String(v.value));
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

/**
 * The settings keys the extension records in `config.json` (all of {@link SETTINGS}).
 * @returns {string[]}
 */
const configKeys = () => Object.keys(SETTINGS);

module.exports = { readServerSettings, parseValue, envName, configKeys, SETTINGS, ALLOW_XAE_BUILD, CONFIRM_XAE_BUILD, ALLOW_TEST_RUN, USER_SCOPE_SETTINGS };
