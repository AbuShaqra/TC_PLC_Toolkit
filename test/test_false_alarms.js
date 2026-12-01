/**
 * @file test_false_alarms.js
 * @description Regression probes for three diagnostics false alarms found on a real, compiling
 * project (ROADMAP backlog "Diagnostics false alarms on correct code"). Every fixture here is
 * synthetic; each case asserts both halves: the correct code stays silent, and the genuine error next
 * to it is still flagged.
 *
 *   1. An enum value used without its type prefix (`STATE_IDLE` for `E_Steps.STATE_IDLE`). TwinCAT
 *      accepts it unless the enum is `{attribute 'qualified_only'}`. Checked in every place a value
 *      can be written: a POU body, a POU's declaration initialiser, a method body, a GVL initialiser
 *      and a struct DUT's field initialiser; plus a library enum known only from the `.tmc`.
 *   2. The Event Logger's generated `TC_EVENTS` / `TC_EVENT_CLASSES`. Their shape in the type system
 *      is not confirmed, so they are implicit globals of unknown type (silence, not a resolution).
 *   3. The implicit members of an `ANY` / `ANY_*` input: `pValue`, `diSize`, `TypeClass`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseAndIndexDocument, clearWorkspaceIndex, getWorkspaceSymbolIndex } = require('../src/lsp/parser');
const { indexXmlObject } = require('../src/lsp/xmlIndexer');
const { provideDiagnostics } = require('../src/lsp/features');
const { parseTwinCatXml } = require('../src/xmlParser');
const { convertXmlToSt } = require('../src/stConverter');
const { indexTypeSystem, clearLibrarySymbols, isTypeSystemEnumValue } = require('../src/lsp/libsymbols');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

/** TwinCAT XML around one object's declaration (and optional body / method). */
function dut(name, decl) {
    return `<?xml version="1.0" encoding="utf-8"?>
<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4026.18">
  <DUT Name="${name}" Id="{55555555-5555-5555-5555-555555555555}">
    <Declaration><![CDATA[${decl}]]></Declaration>
  </DUT>
</TcPlcObject>`;
}
function gvl(name, decl) {
    return `<?xml version="1.0" encoding="utf-8"?>
<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4026.18">
  <GVL Name="${name}" Id="{66666666-6666-6666-6666-666666666666}">
    <Declaration><![CDATA[${decl}]]></Declaration>
  </GVL>
</TcPlcObject>`;
}
function pou(name, decl, body, methodDecl, methodBody) {
    const method = methodDecl ? `
    <Method Name="Run" Id="{77777777-7777-7777-7777-777777777778}">
      <Declaration><![CDATA[${methodDecl}]]></Declaration>
      <Implementation>
        <ST><![CDATA[${methodBody}]]></ST>
      </Implementation>
    </Method>` : '';
    return `<?xml version="1.0" encoding="utf-8"?>
<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4026.18">
  <POU Name="${name}" Id="{77777777-7777-7777-7777-777777777777}" SpecialFunc="None">
    <Declaration><![CDATA[${decl}]]></Declaration>
    <Implementation>
      <ST><![CDATA[${body}]]></ST>
    </Implementation>${method}
  </POU>
</TcPlcObject>`;
}

clearWorkspaceIndex();
const index = getWorkspaceSymbolIndex();

/**
 * Indexes an XML object and diagnoses its raw ST unit, the way server.js does for an open document.
 * @returns {string[]} Diagnostic messages.
 */
function diagnoseXml(fileName, xml) {
    const uri = `file:///tmp/_false_alarms/${fileName}`;
    indexXmlObject(index, xml, uri);
    const unit = convertXmlToSt(parseTwinCatXml(xml), { raw: true }).stText;
    parseAndIndexDocument(unit, uri);
    return provideDiagnostics(unit, index, uri).map(d => d.message);
}

/** Diagnoses a plain ST unit (a POU of its own) against the index. */
let probe = 0;
function diagnoseSt(st) {
    const uri = `file:///tmp/_false_alarms/Probe_${probe++}.st`;
    parseAndIndexDocument(st, uri);
    return provideDiagnostics(st, index, uri).map(d => d.message);
}

const notDeclared = (msgs, name) => msgs.some(m => m.includes(`"${name}" is not declared`));

// ---- 1. Unprefixed enum values ----
console.log('\n--- 1. enum values without their type prefix ---');
const ENUMS = {
    'E_Steps.TcDUT': dut('E_Steps', `TYPE E_Steps :
(
    STATE_IDLE := 0,
    STATE_RUN,
    STATE_SHARED
) INT;
END_TYPE`),
    'E_Plain.TcDUT': dut('E_Plain', `TYPE E_Plain :
(
    PLAIN_A,
    PLAIN_B
);
END_TYPE`),
    'E_Other.TcDUT': dut('E_Other', `TYPE E_Other :
(
    STATE_SHARED := 10,
    OTHER_X
);
END_TYPE`),
    'E_Strict.TcDUT': dut('E_Strict', `{attribute 'qualified_only'}
{attribute 'strict'}
TYPE E_Strict :
(
    STRICT_A := 0,
    STRICT_B,
    STATE_IDLE
);
END_TYPE`)
};
for (const [file, xml] of Object.entries(ENUMS)) {
    indexXmlObject(index, xml, `file:///tmp/_false_alarms/${file}`);
}
assert(index['E_Steps'] && index['E_Steps'].qualifiedOnly === false, 'an enum DUT without the pragma records qualifiedOnly = false');
assert(index['E_Strict'] && index['E_Strict'].qualifiedOnly === true, 'a qualified_only enum DUT records qualifiedOnly = true');

{
    const msgs = diagnoseXml('FB_Steps.TcPOU', pou('FB_Steps', `FUNCTION_BLOCK FB_Steps
VAR
    eStep : E_Steps := STATE_IDLE;
    ePlain : E_Plain := PLAIN_B;
    eStrict : E_Strict;
END_VAR`, `eStep := STATE_RUN;
IF eStep = STATE_IDLE THEN
    ePlain := PLAIN_A;
END_IF
CASE eStep OF
    STATE_IDLE: eStep := E_Steps.STATE_RUN;
    STATE_RUN: eStep := STATE_SHARED;
END_CASE
eStrict := E_Strict.STRICT_A;
eStrict := STRICT_B;
eStep := STATE_TYPO;`, `METHOD Run : BOOL
VAR
    eLocal : E_Steps := STATE_RUN;
END_VAR`, `eLocal := STATE_IDLE;
Run := eLocal = PLAIN_A;`));
    for (const name of ['STATE_IDLE', 'STATE_RUN', 'PLAIN_A', 'PLAIN_B', 'STATE_SHARED']) {
        assert(!notDeclared(msgs, name), `POU body / init / method: unprefixed "${name}" is not flagged (got ${JSON.stringify(msgs)})`);
    }
    assert(notDeclared(msgs, 'STRICT_B'), 'a qualified_only enum value without its prefix is still flagged');
    assert(notDeclared(msgs, 'STATE_TYPO'), 'a name in no enum is still flagged');
    assert(!msgs.some(m => m.includes('STRICT_A')), 'the qualified_only enum value with its prefix is not flagged');
}
{
    const msgs = diagnoseXml('GVL_Steps.TcGVL', gvl('GVL_Steps', `VAR_GLOBAL
    eStart : E_Steps := STATE_RUN;
    eBad : E_Strict := STRICT_A;
END_VAR`));
    assert(!notDeclared(msgs, 'STATE_RUN'), `GVL initialiser: unprefixed value is not flagged (got ${JSON.stringify(msgs)})`);
    assert(notDeclared(msgs, 'STRICT_A'), 'GVL initialiser: a qualified_only value without its prefix is still flagged');
}
{
    const msgs = diagnoseXml('ST_Steps.TcDUT', dut('ST_Steps', `TYPE ST_Steps :
STRUCT
    eStep : E_Steps := STATE_IDLE;
    eWrong : E_Strict := STRICT_B;
END_STRUCT
END_TYPE`));
    assert(!notDeclared(msgs, 'STATE_IDLE'), `struct field initialiser: unprefixed value is not flagged (got ${JSON.stringify(msgs)})`);
    assert(notDeclared(msgs, 'STRICT_B'), 'struct field initialiser: a qualified_only value without its prefix is still flagged');
}
{
    // STATE_IDLE is in E_Steps (unqualified) AND E_Strict (qualified_only): one enum allows it, so
    // it is not flagged — whichever enum the code means, nothing proves it wrong.
    const msgs = diagnoseSt(`FUNCTION_BLOCK FB_Shared
VAR
    n : INT;
END_VAR
n := STATE_IDLE;
n := STATE_SHARED;
END_FUNCTION_BLOCK`);
    assert(msgs.length === 0, `a value shared by two enums is not flagged (got ${JSON.stringify(msgs)})`);
}
{
    // The open enum's own unit: an unsaved edit that adds the pragma is honoured (parser.js).
    const uri = 'file:///tmp/_false_alarms/E_Plain.TcDUT';
    const edited = dut('E_Plain', `{attribute 'qualified_only'}
TYPE E_Plain :
(
    PLAIN_A,
    PLAIN_B
);
END_TYPE`);
    parseAndIndexDocument(convertXmlToSt(parseTwinCatXml(edited), { raw: true }).stText, uri);
    assert(index['E_Plain'].qualifiedOnly === true, 'an unsaved qualified_only pragma on the open enum is picked up');
    const msgs = diagnoseSt(`FUNCTION_BLOCK FB_AfterEdit
VAR
    e : E_Plain;
END_VAR
e := PLAIN_A;
e := E_Plain.PLAIN_B;
END_FUNCTION_BLOCK`);
    assert(notDeclared(msgs, 'PLAIN_A'), `after the edit, the unprefixed value is flagged (got ${JSON.stringify(msgs)})`);
    assert(!msgs.some(m => m.includes('PLAIN_B')), 'after the edit, the prefixed value is not flagged');
}
{
    // A library enum known only from the `.tmc`: whether it is qualified_only is not known there,
    // so its values are never flagged — and the value names are not resolved into anything either.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_false_alarms_'));
    try {
        fs.writeFileSync(path.join(root, 'Proj.tmc'), '<?xml version="1.0" encoding="utf-8"?><TcModuleClass><DataTypes>' +
            '<DataType><Name>E_LibMode</Name><BitSize>16</BitSize><BaseType>INT</BaseType>' +
            '<EnumInfo><Text>eLibAuto</Text><Enum>0</Enum></EnumInfo><EnumInfo><Text>eLibManual</Text><Enum>1</Enum></EnumInfo></DataType>' +
            '</DataTypes></TcModuleClass>');
        indexTypeSystem(root, index);
        assert(isTypeSystemEnumValue('ELIBAUTO', index), 'a .tmc enum value is recorded (any casing)');
        const msgs = diagnoseSt(`FUNCTION_BLOCK FB_LibEnum
VAR
    e : E_LibMode;
END_VAR
e := eLibAuto;
e := eLibManual;
e := eLibTypo;
END_FUNCTION_BLOCK`);
        assert(!notDeclared(msgs, 'eLibAuto') && !notDeclared(msgs, 'eLibManual'),
            `.tmc enum values without their prefix are not flagged (got ${JSON.stringify(msgs)})`);
        assert(notDeclared(msgs, 'eLibTypo'), 'a name in no .tmc enum is still flagged');
        clearLibrarySymbols(index);
        assert(!isTypeSystemEnumValue('eLibAuto', index), 'clearing the library registry forgets .tmc enum values');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

// ---- 2. Event Logger globals ----
console.log('\n--- 2. TC_EVENTS / TC_EVENT_CLASSES ---');
{
    const msgs = diagnoseSt(`FUNCTION_BLOCK FB_Events
VAR
    nId : UDINT;
END_VAR
nId := TC_EVENTS.MyEventClass.MyEvent.nEventId;
nId := TC_EVENT_CLASSES.MyEventClass.Data1;
nId := TC_EVENTS_TYPO;
END_FUNCTION_BLOCK`);
    assert(!msgs.some(m => /"TC_EVENTS"|"TC_EVENT_CLASSES"|MyEventClass|MyEvent|nEventId|Data1/.test(m)),
        `TC_EVENTS / TC_EVENT_CLASSES and their members are not flagged (got ${JSON.stringify(msgs)})`);
    assert(notDeclared(msgs, 'TC_EVENTS_TYPO'), 'a misspelt global is still flagged');
}

// ---- 3. Implicit members of ANY ----
console.log('\n--- 3. ANY / ANY_* members ---');
{
    const msgs = diagnoseSt(`FUNCTION F_AnyProbe : DINT
VAR_INPUT
    anyValue : ANY;
    anyNum : ANY_NUM;
END_VAR
VAR
    p : POINTER TO BYTE;
    n : DINT;
END_VAR
p := anyValue.pValue;
n := anyValue.diSize + anyNum.diSize;
p := anyNum.pValue;
IF anyValue.TypeClass = __SYSTEM.TYPE_CLASS.TYPE_BOOL THEN
    n := 0;
END_IF
n := anyValue.pValue^;
n := anyValue.somethingElse;
n := anyValue.diSize.notAMember;
END_FUNCTION`);
    assert(!msgs.some(m => /"pValue"|"diSize"|"TypeClass"|TYPE_BOOL|TYPE_CLASS/.test(m)),
        `pValue / diSize / TypeClass on ANY and ANY_* are members (got ${JSON.stringify(msgs)})`);
    assert(!msgs.some(m => m.includes('somethingElse')), 'an undocumented member of ANY is not flagged (cannot be proved absent)');
    assert(msgs.some(m => m.includes('"notAMember" is not a member of type "DINT"')), 'diSize resolves to DINT (a member of it is still checked)');
}

console.log(`\n--- FALSE ALARM TESTS COMPLETE with ${errors} errors ---`);
process.exit(errors > 0 ? 1 : 0);
