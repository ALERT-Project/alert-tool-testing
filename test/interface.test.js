import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTool, tick, type, click, generateNote } from './harness.js';
import { iconSetForPath } from '../src/js/utils.js';
import { readFileSync } from 'node:fs';

// Interface tests, against the real index.html and the real built bundle.
//
// jsdom has no layout engine, so nothing here can tell you whether the page *looks* right -
// that still needs a human and a browser. What it can prove is that the wiring is connected:
// that a control exists, that clicking it does what it claims, and that the things removed
// over the last few batches are genuinely gone rather than merely hidden.
//
// Run against dist/bundle.js, so `npm run build` has to have happened first.

test('page loads and the tool initialises', async () => {
    const { document, close } = await loadTool();
    assert.ok(document.getElementById('catText'), 'category display exists');
    assert.equal(document.getElementById('catText').textContent, 'CAT 3', 'starts at CAT 3');
    close();
});

test('every input and textarea opts out of browser autofill', async () => {
    const { document, close } = await loadTool();
    const fields = [...document.querySelectorAll('input, textarea')];
    const missing = fields.filter(el => el.getAttribute('autocomplete') !== 'off');
    assert.ok(fields.length > 100, `sanity: found ${fields.length} fields`);
    assert.deepEqual(missing.map(el => el.id || '(no id)'), [],
        'includes fields injected by plugins after startup');
    close();
});

test('spellcheck is disabled, so browsers cannot send free text to a remote checker', async () => {
    const { document, close } = await loadTool();
    const checked = [...document.querySelectorAll('textarea')].filter(el => el.getAttribute('spellcheck') !== 'false');
    assert.deepEqual(checked.map(el => el.id), []);
    close();
});

test('typing a risk factor moves the category', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptAge', '82');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 2');
    type(window, 'c_hr', '140');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1');
    close();
});

test('the notice region shows one notice at a time and counts the rest', async () => {
    const { window, document, close } = await loadTool();
    const region = document.getElementById('noticeRegion');

    // Completeness is the only notice on a blank form.
    await tick(window);
    assert.ok(!region.hidden, 'completeness nudge is showing');
    assert.match(region.textContent, /Not yet recorded/);
    assert.equal(region.querySelectorAll('.notice-title').length, 1, 'exactly one notice rendered');

    // Fill the identifiers and it stands down.
    type(window, 'ptName', 'ABC');
    type(window, 'ptMrn', '123');
    type(window, 'reviewerInitials', 'XY');
    document.getElementById('ptWard').value = '6B';
    document.getElementById('ptWard').dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window);
    assert.ok(region.hidden, 'nothing left to say');
    close();
});

test('the completeness notice asks for initials, not a patient name', async () => {
    const { window, document, close } = await loadTool();
    await tick(window);
    const text = document.getElementById('noticeRegion').textContent;
    assert.match(text, /Patient initials/);
    assert.ok(!/Patient Name/.test(text), 'the tool only ever collects initials');
    close();
});

test('the discharge confirmation is shown for CAT 1, not only CAT 3', async () => {
    const { window, document, close } = await loadTool();
    const modal = document.getElementById('dischargeConfirmModal');
    assert.ok(modal, 'modal exists under its new, category-neutral id');
    assert.notEqual(modal.style.display, 'flex', 'starts closed');

    // A CAT 1 patient, ticked for discharge, must still be asked.
    type(window, 'c_hr', '140');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1');

    const chk = document.getElementById('chk_discharge_alert');
    chk.checked = true;
    chk.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window);

    assert.equal(modal.style.display, 'flex', 'confirmation opened');
    assert.equal(chk.checked, false, 'discharge is not applied until confirmed');
    close();
});

test('the discharge question changes with the review mode', async () => {
    const { window, document, close } = await loadTool();
    const body = document.getElementById('discharge_confirm_body');

    window.openDischargeConfirm('full');
    assert.match(body.textContent, /2 completed ALERT reviews/);
    assert.ok(!/physical/i.test(body.textContent), 'does not ask about something already true');

    const chart = document.querySelector('input[name="reviewModeType"][value="chart"]');
    chart.checked = true;
    chart.dispatchEvent(new window.Event('change', { bubbles: true }));
    window.openDischargeConfirm('full');
    assert.match(body.textContent, /one physical review/, 'asks only when today is a chart review');
    close();
});

test('confirming discharge applies it; declining does not', async () => {
    const { window, document, close } = await loadTool();
    window.openDischargeConfirm('full');
    click(window, '#btn_discharge_confirm_no');
    await tick(window);
    assert.equal(document.getElementById('chk_discharge_alert').checked, false);

    window.openDischargeConfirm('full');
    click(window, '#btn_discharge_confirm_yes');
    await tick(window);
    assert.equal(document.getElementById('chk_discharge_alert').checked, true);
    close();
});

test('the LOS mitigator appears only past 4 days, and suppresses the escalation', async () => {
    const { window, document, close } = await loadTool();
    const wrapper = document.getElementById('los_risk_wrapper');
    assert.equal(wrapper.style.display, 'none', 'hidden for a short stay');

    type(window, 'icuLos', '6');
    type(window, 'bl_wcc', '18');
    await tick(window);
    assert.equal(wrapper.style.display, 'block', 'offered for a long stay');
    assert.equal(document.getElementById('catText').textContent, 'CAT 1');

    click(window, '#btn_los_mitigated');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 2', 'no longer escalates');
    close();
});

test('the LOS mitigator is not offered once immobility is recorded', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'icuLos', '6');
    await tick(window);
    assert.equal(document.getElementById('los_risk_wrapper').style.display, 'block');

    click(window, '#seg_immobility .seg-btn[data-value="true"]');
    await tick(window);
    assert.equal(document.getElementById('los_risk_wrapper').style.display, 'none');
    close();
});

test('both mitigator boxes collapse when the form is cleared', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptAge', '82');
    type(window, 'icuLos', '6');
    await tick(window);
    assert.equal(document.getElementById('age_risk_wrapper').style.display, 'block');
    assert.equal(document.getElementById('los_risk_wrapper').style.display, 'block');

    click(window, '#confirmClearData');
    await tick(window);
    assert.equal(document.getElementById('age_risk_wrapper').style.display, 'none');
    assert.equal(document.getElementById('los_risk_wrapper').style.display, 'none');
    assert.equal(document.getElementById('los_mitigate_reason').value, '');
    close();
});

test('the infection downtrend question no longer mentions antibiotics', async () => {
    const { document, close } = await loadTool();
    const labels = [...document.querySelectorAll('label')].map(l => l.textContent).join(' ');
    assert.ok(!/antibiotic/i.test(labels), 'the three-part question is gone from every label');
    assert.match(labels, /infection markers\s+downtrending/i);
    close();
});

test('the orphaned handover banner is gone', async () => {
    const { document, close } = await loadTool();
    assert.equal(document.getElementById('handoverBanner'), null);
    assert.equal(document.getElementById('btnApproveHandoverDischarge'), null);
    close();
});

test('new fields are present and registered', async () => {
    const { document, close } = await loadTool();
    ['bloods_date', 'bloods_time', 'inr_target', 'aptt_target', 'los_mitigate_reason']
        .forEach(id => assert.ok(document.getElementById(id), `#${id} exists`));
    close();
});

test('the generated note carries no characters the DMR cannot render', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'icuLos', '6');
    type(window, 'c_hr', '118');
    type(window, 'bl_hb', '94');
    window.prevBloods = { hb: '118', cr_review: '120' };
    type(window, 'bl_cr_review', '180');
    await tick(window);

    generateNote(window);
    await tick(window);

    const note = document.getElementById('summary').value;
    assert.ok(note.length > 0, 'a note was produced');
    const nonAscii = note.match(/[^\x00-\x7F]/g);
    assert.deepEqual(nonAscii, null, `note contains ${nonAscii} which the DMR cannot render`);
    close();
});

test('the note states no review-hours commitment and keeps one risk list', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'icuLos', '6');
    await tick(window);
    generateNote(window);
    await tick(window);

    const note = document.getElementById('summary').value;
    assert.match(note, /ALERT nursing post ICU reviews continue/);
    assert.ok(!/up to \d+h post-ICU stepdown/.test(note), 'no hours promised in the record');
    assert.ok(!/Considered, not counted/.test(note), 'one list, not two');
    assert.match(note, /mitigated: no other risk factors identified/, 'discounted risks say so inline');
    close();
});

test('the on-screen plan still shows the review schedule', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptAge', '82');
    await tick(window);
    assert.match(document.getElementById('followUpInstructions').textContent, /48h/,
        'the ladder stays on screen for the clinician');
    close();
});


// --- Data minimisation --------------------------------------------------------------------

test('an imported note cannot put a full name or URN into the tool', async () => {
    const { window, document, close } = await loadTool();
    // maxlength stops a clinician typing a full name; it does not stop the importer assigning
    // one, which is how a DMR note's real identifiers would have got in.
    type(window, 'importText', [
        'ALERT CNS post ICU review - Physical review',
        'Patient: Casey Bond | URN: ...9876543 | Location: 4B, Room: 12',
        'Age: 61'
    ].join('\n'));
    click(window, '#runImport');
    await tick(window);

    assert.equal(document.getElementById('ptName').value, 'CB', 'reduced to initials');
    assert.equal(document.getElementById('ptMrn').value, '543', 'last three digits only');
    close();
});

test('initials already in the tool\'s own format survive a round trip', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'importText', 'Patient: ABC | URN: ...123 | Location: 4B, Room: 12');
    click(window, '#runImport');
    await tick(window);
    assert.equal(document.getElementById('ptName').value, 'ABC', 'not collapsed to one letter');
    close();
});

test('the identifier fields cannot be typed past three characters', async () => {
    const { document, close } = await loadTool();
    assert.equal(document.getElementById('ptName').getAttribute('maxlength'), '3');
    assert.equal(document.getElementById('ptMrn').getAttribute('maxlength'), '3');
    close();
});

test('a room label with a letter in it imports and stays editable', async () => {
    const { window, document, close } = await loadTool();
    // #ptBed used to be type=number, which discards "24B" on assignment: the scraped room
    // vanished and could not be typed back in either.
    type(window, 'importText', 'Patient: ABC | URN: ...123 | Location: 4B, Room: 24B');
    click(window, '#runImport');
    await tick(window);

    assert.equal(document.getElementById('ptBed').value, '24B');
    type(window, 'ptBed', 'A4');
    assert.equal(document.getElementById('ptBed').value, 'A4');
    close();
});

test('a note written with blank identifiers does not import its own dashes', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'importText', 'Patient: -- | URN: ... | Location: --, Room: --');
    click(window, '#runImport');
    await tick(window);

    assert.equal(document.getElementById('ptName').value, '');
    assert.equal(document.getElementById('ptBed').value, '');
    close();
});

test('2L nasal prongs scores on the ADDS calculator', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnAddsOverride');   // no-op if absent; the calculator lives in the page
    click(window, '.o2-chip[data-val="RA"]');
    await tick(window);
    assert.equal(String(document.getElementById('score_o2').innerText), '0', 'room air scores nothing');

    click(window, '.o2-chip[data-val="1LNP"]');
    await tick(window);
    assert.equal(String(document.getElementById('score_o2').innerText), '0', '1L stays at nothing');

    click(window, '.o2-chip[data-val="2LNP"]');
    await tick(window);
    assert.equal(String(document.getElementById('score_o2').innerText), '1', '2L scores 1');

    click(window, '.o2-chip[data-val="3LNP"]');
    await tick(window);
    assert.equal(String(document.getElementById('score_o2').innerText), '1', 'and so does 3L');
    close();
});

test('1.5L nasal prongs is read as 1.5L, not 1L, from either chip', async () => {
    const { window, document, close } = await loadTool();
    click(window, '.quick-select[data-target="b_device"][data-value="1.5LNP"]');
    await tick(window);
    assert.equal(document.getElementById('b_device').value, '1.5LNP');
    assert.equal(document.getElementById('npFlow').value, '1.5');
    assert.equal(document.querySelector('#seg_resp_concern .seg-btn.active'), null,
        'low-flow prongs do not open the respiratory gate');
    close();

    const t2 = await loadTool();
    click(t2.window, '.o2-chip[data-val="1.5LNP"]');
    await tick(t2.window);
    assert.equal(String(t2.document.getElementById('score_o2').innerText), '0');
    assert.equal(t2.document.getElementById('npFlow').value, '1.5');
    t2.close();
});

test('nasal prongs chosen in the gate are written into A-E as xxLNP', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#oxMod .select-btn[data-value="NP"]');
    type(window, 'npFlow', '2');
    await tick(window);
    assert.equal(document.getElementById('b_device').value, '2LNP');
    close();
});

test('the ADDS calculator Airway chips fill the A line and score nothing', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    click(window, '.calc-airway-chip[data-airway="patent"]');
    await tick(window);
    assert.equal(document.getElementById('airway_a').value, 'Patent');
    assert.equal(document.getElementById('adds').value, '', 'an airway alone writes no ADDS');
    assert.ok(document.getElementById('calc_airway_other').hidden);

    click(window, '.calc-airway-chip[data-airway="other"]');
    assert.equal(document.getElementById('calc_airway_other').hidden, false);
    type(window, 'calc_airway_other', 'Trache');
    await tick(window);
    // Typing trache sets the oxygen mode, as typing it into A-E does, and that names it in full.
    assert.ok(document.querySelector('#oxMod .select-btn[data-value="Trache"]').classList.contains('active'));
    assert.equal(document.getElementById('airway_a').value, 'Tracheostomy');
    type(window, 'calc_airway_other', 'Trache 8.0 cuffed');
    await tick(window);
    assert.equal(document.getElementById('airway_a').value, 'Trache 8.0 cuffed', 'the clinician\'s own words win');

    generateNote(window);
    await tick(window);
    assert.match(document.getElementById('summary').value, /^A: Trache 8\.0 cuffed$/m);

    document.dispatchEvent(new window.Event('resetAddsCalc'));
    assert.equal(document.getElementById('calc_airway_other').value, '');
    assert.ok(document.getElementById('calc_airway_other').hidden);
    assert.deepEqual([...document.querySelectorAll('.calc-airway-chip.active')].map(b => b.dataset.airway),
        ['patent'], 'reset goes back to Patent selected');
    close();
});

test('the calculator starts on Patent and writes it only once obs are entered', async () => {
    const { window, document, close } = await loadTool();
    assert.ok(document.querySelector('.calc-airway-chip[data-airway="patent"]').classList.contains('active'));
    await tick(window);
    assert.equal(document.getElementById('airway_a').value, '', 'no obs taken, no airway claimed');

    type(window, 'calc_rr', '15-20');
    await tick(window);
    assert.equal(document.getElementById('airway_a').value, 'Patent');

    // Cleared by hand after that, it stays cleared.
    type(window, 'airway_a', '');
    type(window, 'calc_hr', '80');
    await tick(window);
    assert.equal(document.getElementById('airway_a').value, '');
    close();

    // An airway already named is not overwritten by the default.
    const t2 = await loadTool();
    type(t2.window, 'airway_a', 'Laryngectomy');
    type(t2.window, 'calc_rr', '15-20');
    await tick(t2.window);
    assert.equal(t2.document.getElementById('airway_a').value, 'Laryngectomy');
    t2.close();
});

test('a manual category selection is not annotated in the DMR note', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '4');
    await tick(window);
    click(window, '#override_amber');
    await tick(window);

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.ok(note.includes('ALERT Nursing Review Category - CAT 2'), 'the clinician\'s choice is the category');
    assert.ok(!/manually set/i.test(note), 'and it is not editorialised');
    close();
});

test('the device dwell line reports days without calling them long', async () => {
    const { window, document, close } = await loadTool();
    // Built from local parts, not toISOString: the app counts dwell in local days, so a UTC
    // date string made this test read 13d for anyone running it west of Greenwich in the
    // morning.
    const d = new Date(Date.now() - 12 * 86400000);
    const old = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    click(window, '.device-add-group .btn[data-device-type="PIVC"]');
    await tick(window);
    const dateEl = document.querySelector('#devices-container .device-date');
    assert.ok(dateEl, 'the PIVC row was added');
    dateEl.value = old;
    dateEl.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window);

    const shown = document.getElementById('devices-container').textContent;
    assert.match(shown, /12d dwell/, 'the day count is still reported');
    assert.ok(!/long dwell/i.test(shown), 'no "long"/"very long" wording on screen');

    type(window, 'ptName', 'ABC');
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.match(note, /12d dwell/);
    assert.ok(!/long dwell/i.test(note), 'nor in the note');
    close();
});

test('the reviewer field marks itself until a reviewer is named', async () => {
    const { window, document, close } = await loadTool();
    const field = document.querySelector('.rs-field-reviewer');
    assert.ok(field, 'the reviewer field is its own marked block');

    type(window, 'ptName', 'ABC');
    await tick(window);
    assert.ok(field.classList.contains('reviewer-missing'), 'an empty box says so');

    type(window, 'reviewerInitials', 'CB');
    await tick(window);
    assert.ok(!field.classList.contains('reviewer-missing'), 'and stops once filled');
    close();
});

// --- Note hygiene: only fields with data reach the DMR -----------------------------------

test('a note with no ward or bed prints no location and no dashes', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'icuLos', '6');
    await tick(window);
    generateNote(window);
    await tick(window);

    const note = document.getElementById('summary').value;
    assert.match(note, /Patient: ABC/);
    assert.ok(!/Location:/.test(note), 'no empty Location');
    assert.ok(!/Room:/.test(note), 'no empty Room');
    assert.ok(!/--/.test(note), 'no placeholder dashes anywhere in the note');
    assert.ok(!/Reason for ICU Admission/.test(note), 'no empty admission reason');
    close();
});

test('the note names the ward the clinician typed, not the word "Other"', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'ptWard', 'Other');
    type(window, 'ptWardOther', 'Short Stay Unit');
    type(window, 'ptBed', '4A');
    await tick(window);
    generateNote(window);
    await tick(window);

    const note = document.getElementById('summary').value;
    assert.match(note, /Location: Short Stay Unit, Room: 4A/);
    assert.ok(!/Location: Other/.test(note));
    close();
});

test('the reviewer field holds initials, not a name', async () => {
    const { document, close } = await loadTool();
    assert.equal(document.getElementById('reviewerInitials').getAttribute('maxlength'), '3');
    close();
});

// --- Quick Review layout ------------------------------------------------------------------

test('the category buttons live inside the category card and still work', async () => {
    const { window, document, close } = await loadTool();
    // They used to be a separate card 800 lines up the page. The move must not break the
    // listeners bound to them by id.
    assert.ok(document.getElementById('section-category').contains(document.getElementById('override_red')),
        'the decision sits with the evidence for it');

    type(window, 'ptName', 'ABC');
    await tick(window);
    click(window, '#override_red');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1');
    close();
});

test('deleting a computed risk takes it out of the note and the category', async () => {
    for (const quick of [true, false]) {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'stepdownDate', '2026-08-20');
        type(window, 'adds', '1');
        await tick(window);
        if (quick) { click(window, 'input[name="reviewDepth"][value="quick"]'); await tick(window, 700); }
        type(window, 'b_spo2', '84');
        await tick(window);
        assert.equal(document.getElementById('catText').textContent, 'CAT 1', 'the risk fires');

        // The row says delete, so it has to leave the way every other row on that list does.
        // The rule kept firing regardless, so a struck-through entry printed in the DMR
        // anyway - which made the control a lie.
        const row = () => document.querySelector('#scraped_issues_list .scraped-issue-row');
        click(window, row().querySelector('.scraped-issue-resolve'));
        await tick(window);
        generateNote(window);
        await tick(window);
        let note = document.getElementById('summary').value;
        assert.ok(!/Hypoxia/.test(note), `deleted risk leaves the note (${quick ? 'quick' : 'full'})`);
        assert.equal(document.getElementById('catText').textContent, 'CAT 3',
            'and stops driving the category - a note omitting a risk that set the category would be worse');

        // The measurement behind it is untouched: this deletes a finding, not the data.
        assert.match(note, /SpO2 84/, 'the observation still prints');

        // And it is still a delete, not a deletion.
        click(window, row().querySelector('.scraped-issue-resolve'));
        await tick(window);
        generateNote(window);
        await tick(window);
        assert.match(document.getElementById('summary').value, /Hypoxia/, 'undo brings it back');
        assert.equal(document.getElementById('catText').textContent, 'CAT 1');
        close();
    }
});

test('an empty list stays empty, in both modes', async () => {
    const { window, document, close } = await loadTool();
    const risks = document.getElementById('scraped_issues_list');
    const factors = document.getElementById('patient_factors_list');
    assert.equal(risks.innerHTML, '', 'Full Review leaves them blank');
    assert.equal(factors.innerHTML, '');

    // Quick Review used to write a line into each empty card explaining what belonged in it.
    // The card title and the add row beneath already say that, so it was a third voice saying
    // the same thing in the mode built to have less on the page.
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window);
    assert.equal(risks.innerHTML, '', 'and so does Quick Review');
    assert.equal(factors.innerHTML, '');

    click(window, 'input[name="reviewDepth"][value="full"]');
    await tick(window);
    assert.equal(risks.innerHTML, '');
    close();
});

test('Quick Review puts lines in the rail and the write-up in the wide column', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window);

    const inCell = (cell, id) => document.getElementById(cell).contains(document.getElementById(id));
    assert.ok(inCell('qgLeft', 'section-devices'), 'lines moved to the rail');
    assert.ok(inCell('qgRight', 'scraped_risks_wrapper'));
    assert.ok(inCell('qgRight', 'quick_notes_wrapper'), 'notes joined to the review list');
    assert.ok(inCell('qgBottom', 'override_card'), 'category buttons ride with the bottom band');
    close();
});

test('the Quick Review-only cards carry no inline display of their own', async () => {
    const { window, document, close } = await loadTool();
    // Their visibility moved from an inline style to body.quick-review-active in style.css:
    // the inline display outranked the stylesheet, so the write-up panel could never be the
    // flex column it needs to be to stretch, and it kept a dead band at its foot. jsdom does
    // not load the stylesheet (see harness.js), so what is asserted here is that nothing
    // writes an inline display any more - the CSS itself is verified in a real browser.
    const notes = document.getElementById('quick_notes_wrapper');
    const list = document.getElementById('scraped_risks_wrapper');
    assert.equal(notes.style.display, '');
    assert.equal(list.style.display, '');

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window);
    assert.equal(notes.style.display, '', 'entering Quick Review must not set one');
    assert.equal(list.style.display, '');

    click(window, 'input[name="reviewDepth"][value="full"]');
    await tick(window);
    assert.equal(notes.style.display, '', 'nor must leaving it');
    assert.equal(list.style.display, '');
    close();
});

test('a floating Quick Review card can be closed from its own corner', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window);

    click(window, '#btnBloodsDetailsToggle');
    await tick(window);
    const bloods = document.getElementById('section-bloods');
    assert.ok(bloods.classList.contains('qr-expanded'), 'the card floats over the page');

    // Closing used to mean finding the Details toggle again, which scrolls out of sight.
    click(window, '#section-bloods .qr-overlay-close');
    await tick(window);
    assert.ok(!bloods.classList.contains('qr-expanded'), 'the corner button closes it');
    assert.ok(document.getElementById('qrBackdrop').hidden, 'and takes the backdrop with it');
    close();
});

test('the floating bloods card can also be closed from the bottom', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window);

    click(window, '#btnBloodsDetailsToggle');
    await tick(window);
    const bloods = document.getElementById('section-bloods');
    assert.ok(bloods.classList.contains('qr-expanded'), 'the card floats over the page');

    // The corner ✕ is sticky, so it never scrolls off - but it is still at the top of a card
    // longer than the overlay. Having scrolled to the end of the bloods grid, the way out
    // should be right there, the way the ADDS calculator has offered it since May.
    const bottom = document.querySelector('#section-bloods .qr-overlay-close-bottom');
    assert.ok(bottom, 'there is a close at the bottom too');
    assert.equal(bloods.lastElementChild, bottom, 'and it is the last thing in the card');

    click(window, bottom);
    await tick(window);
    assert.ok(!bloods.classList.contains('qr-expanded'), 'it closes the card');
    assert.ok(document.getElementById('qrBackdrop').hidden, 'and takes the backdrop with it');
    close();
});

test('a clotting target box suggests no target of its own', async () => {
    const { window, document, close } = await loadTool();
    // "target 2-3" and "target 60-90" read as this patient's target rather than as an example
    // of what to type, which is a clinical claim the tool has no basis for making.
    for (const id of ['inr_target', 'aptt_target']) {
        const el = document.getElementById(id);
        assert.equal(el.placeholder, 'target', `${id} names the field without naming a range`);
        assert.ok(/target/i.test(el.getAttribute('aria-label') || ''), `${id} still says what it is`);
    }
    close();
});

test('what the clinician writes down reaches the DMR note as plain bullets', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    type(window, 'quickNotes', 'Reviewed with bedside nurse\nPlan discussed with team');
    await tick(window);

    type(window, 'manualIssueInput', 'Mobilising with 1 assist');
    click(window, '#btnAddIssue');
    type(window, 'manualIssueInput', 'Family updated re GOC');
    click(window, '#btnAddIssue');
    await tick(window);

    generateNote(window);
    await tick(window);
    let note = document.getElementById('summary').value;

    // Both lists reach the note, each under its own heading, and both headings are ones the
    // importer can read straight back next review.
    assert.match(note, /- Mobilising with 1 assist/);
    assert.match(note, /- Family updated re GOC/);
    assert.match(note, /- Reviewed with bedside nurse/, 'Quick Notes reaches the note');
    assert.match(note, /- Plan discussed with team/, 'one bullet per line');

    // A typed risk belongs under the risk heading so it survives into tomorrow's note. Quick
    // Notes describe the patient, so they land under patient factors.
    const factorsAt = note.indexOf('PATIENT FACTORS:');
    const risksAt = note.indexOf('IDENTIFIED ICU READMISSION RISK FACTORS');
    assert.ok(factorsAt > -1 && factorsAt < risksAt, 'patient factors come first');
    assert.ok(note.indexOf('- Reviewed with bedside nurse') > factorsAt, 'Quick Notes are patient factors');
    assert.ok(note.indexOf('- Reviewed with bedside nurse') < risksAt);
    assert.ok(note.indexOf('- Mobilising with 1 assist') > risksAt, 'a typed risk sits under the risk heading');
    assert.ok(factorsAt > note.indexOf('ADDS: 2'), 'and both sit below the score');

    // Resolving an entry takes it out, the same way it leaves the handover line.
    click(window, '#scraped_issues_list .scraped-issue-row .scraped-issue-resolve');
    await tick(window);
    generateNote(window);
    await tick(window);
    note = document.getElementById('summary').value;
    assert.ok(!/Mobilising with 1 assist/.test(note), 'resolved entries drop out');
    assert.match(note, /Family updated re GOC/, 'the rest stay');
    close();
});

test('everything left standing on the Review List reaches the note, not just typed entries', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    await tick(window);

    // Exactly what the importer stages from a previous note: a risk that didn't land on a
    // gate, and the mobility line. Both sat on the list looking like a manual entry and went
    // nowhere - in Quick Review that list is most of the review.
    window.addActiveIssue({ text: 'Awaiting dietitian review', source: 'scraped', severity: 'amber', key: 'scraped_risk_0' });
    window.addActiveIssue({ text: 'Family requesting GOC discussion', source: 'scraped', severity: 'amber', key: 'scraped_risk_1' });
    window.renderScrapedIssuesList();
    await tick(window);

    generateNote(window);
    await tick(window);
    let note = document.getElementById('summary').value;
    assert.match(note, /- Awaiting dietitian review/, 'a carried-over risk reaches the note');
    assert.match(note, /- Family requesting GOC discussion/, 'so does a carried-over observation');

    // Resolve means the same thing for a carried-over entry as for a typed one.
    click(window, '#scraped_issues_list .scraped-issue-row .scraped-issue-resolve');
    await tick(window);
    generateNote(window);
    await tick(window);
    note = document.getElementById('summary').value;
    assert.ok(!/dietitian/.test(note), 'resolving takes it back out');
    assert.match(note, /Family requesting GOC discussion/, 'the rest stay');
    close();
});

test('an updated assessment answer replaces the carried one rather than joining it', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'PATIENT FACTORS:',
        '- Mobility: assist x1 with frame',
        '- Son visiting daily',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- None identified',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    // The patient has improved. The note writes mobility from its own field, so yesterday's
    // wording must not survive as a text entry and print underneath today's answer.
    type(window, 'ae_mobility', 'independent with frame');
    await tick(window);
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;

    assert.match(note, /- Mobility: independent with frame/, "today's answer is the one stated");
    assert.ok(!/assist x1 with frame/.test(note), 'and yesterday\'s is not stated beside it');
    assert.match(note, /^- Son visiting daily$/m,
        'a factor with no field of its own still carries across, with no count after it');
    close();
});

test('a carried line nobody has looked at raises one quiet nudge', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Awaiting dietitian review',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    // A carried line reaching today's note unlooked-at is the tool asserting a risk nobody
    // re-assessed. Not blocked - plenty of carried lines are still true - but said once, in
    // the single notice region rather than as a banner of its own.
    const region = document.getElementById('noticeRegion');
    assert.ok(!region.hidden, 'the nudge is raised');
    assert.match(region.textContent, /from the last note/);
    assert.ok(!/carried/i.test(region.textContent), 'without calling the line carried');
    assert.match(region.textContent, /edit or delete/);

    // Acting on the line is what counts as having reviewed it.
    click(window, '#scraped_issues_list .scraped-issue-resolve');
    await tick(window);
    assert.ok(!/from the last note/.test(region.textContent),
        'and it goes as soon as the last one has been dealt with');
    close();
});

test('Psychosocial is formatted like the A-E sections it sits among', async () => {
    const { window, document, close } = await loadTool();
    // It used to wear a bordered box of its own with a larger accent heading - the only
    // section in the panel not built like the others, which made it read as bolted on.
    const headings = [...document.querySelectorAll('.ae-section-heading')].map(h => h.textContent.trim());
    assert.deepEqual(headings, ['A: Airway', 'B: Breathing', 'C: Circulation', 'D: Disability',
        'E: Exposure', 'Psychosocial & Recovery'], 'one heading style for all six');

    const psych = [...document.querySelectorAll('.ae-section-heading')]
        .find(h => /Psychosocial/.test(h.textContent));
    assert.ok(psych.closest('.ae-section-card'), 'in the same card the others use');

    // The controls inside it are untouched.
    click(window, '#seg_pics .seg-btn[data-value="positive"]');
    await tick(window);
    assert.equal(document.querySelector('#seg_pics .seg-btn.active').dataset.value, 'positive');
    assert.equal(document.getElementById('pics_wrapper').style.display, 'block');
    close();
});

// --- Quick Review: a list, not a questionnaire ---------------------------------------------

const gatedNote = [
    'ALERT CNS post ICU review - Physical review',
    'Patient: ABC | URN: ...123',
    'ICU Discharge Date: 18/08/2026',
    '',
    'IDENTIFIED ICU READMISSION RISK FACTORS:',
    '- Respiratory concern - on oxygen, weaning slowly',
    '- Delirium / neuro concern - intermittently confused',
    '- Awaiting dietitian review',
    '',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

test('Quick Review hands the carried gates back and puts their risks on the list', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = gatedNote;
    click(window, '#runImport');
    await tick(window, 900);
    assert.ok(document.querySelectorAll('.input-box.carried-forward').length >= 2,
        'Full Review keeps the gates, which is how a Full Review is completed');

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    // A gate silently set to Yes on the strength of yesterday's note is a finding nobody made
    // today. Quick Review has no gates, so the risk goes on the list instead - in the previous
    // reviewer's own wording, where it can be edited or deleted like anything else.
    assert.equal(document.querySelectorAll('.input-box.carried-forward').length, 0,
        'no gate is left answered on yesterday\'s evidence');
    assert.equal(document.querySelector('#seg_resp_concern .seg-btn.active'), null);
    const risks = document.getElementById('scraped_issues_list').textContent;
    assert.match(risks, /Respiratory concern - on oxygen, weaning slowly/, 'nothing is lost by it');
    assert.match(risks, /Delirium \/ neuro concern - intermittently confused/);
    close();
});

test('releasing a gate does not carry yesterday\'s numbers into today\'s note', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'Bloods (taken 20/08/2026 06:00): WCC 16, CRP 180',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Infection risk - WCC 16, CRP 180',
        '- Awaiting dietitian review',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);
    // Today's markers have halved - which is usually the whole story of the review.
    type(window, 'bl_wcc', '9');
    type(window, 'bl_crp', '60');
    await tick(window);

    // "Infection risk" matched the infection gate on the way in, so the importer's own filter
    // never saw it - the gate was carrying it. Releasing that gate must not smuggle it onto
    // the list in yesterday's numbers.
    const risks = document.getElementById('scraped_issues_list').textContent;
    assert.ok(!/WCC 16/.test(risks), "yesterday's markers do not become today's risk");
    assert.match(risks, /Awaiting dietitian review/, 'a genuine carried risk still travels');

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.ok(!/Infection risk - WCC 16/.test(note), 'and the note does not assert it');
    assert.match(note, /WCC 9 \(16\)/, 'it states the trend instead');
    close();
});

test('Quick Review scores what was measured, and what was left standing', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = gatedNote;
    click(window, '#runImport');
    await tick(window, 900);
    type(window, 'ptAge', '82');
    type(window, 'icuLos', '9');
    await tick(window);
    const fullCat = document.getElementById('catText').textContent;

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    // The gate-driven concerns stop counting - the clinician was never asked about them - but
    // age and ICU stay must not. They are as concrete as any blood result, and an 82-year-old
    // with a nine-day stay cannot score one way in Quick Review and another in Full.
    assert.match(document.getElementById('redFlagList').textContent + document.getElementById('amberFlagList').textContent,
        /Age 82/, 'age still counts');
    assert.match(document.getElementById('amberFlagList').textContent, /9-day ICU stay/, 'so does ICU stay');

    // A risk released from a gate and left standing scores what that gate was scoring. Leaving
    // it there is an affirmative act - the clinician read it and did not delete it - and a real
    // risk sitting in plain sight scoring nothing is how a category gets missed by someone
    // working from the list rather than the gates.
    const flags = document.getElementById('redFlagList').textContent +
                  document.getElementById('amberFlagList').textContent;
    assert.match(flags, /Respiratory concern - on oxygen, weaning slowly/,
        'a carried risk left on the list carries its weight');

    // Deleting it is what withdraws it.
    const rows = [...document.querySelectorAll('#scraped_issues_list .scraped-issue-row')];
    for (const row of rows) {
        if (/Respiratory|Delirium/.test(row.textContent)) click(window, row.querySelector('.scraped-issue-resolve'));
    }
    await tick(window);
    assert.ok(!/Respiratory concern/.test(
        document.getElementById('redFlagList').textContent +
        document.getElementById('amberFlagList').textContent),
        'and deleting it takes the weight away again');
    close();
});

test('a carried blood concern keeps its concern and loses its numbers', async () => {
    const carried = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'Bloods (taken 20/08/2026 06:00): K 2.9',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Electrolyte concern - low K+ 2.9',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');

    // Today's bloods not entered yet. The concern has to survive: dropping it outright meant a
    // carried electrolyte concern simply disappeared - off the list, out of the note and out of
    // the category - which is the way a category gets missed.
    {
        const { window, document, close } = await loadTool();
        click(window, '#btnOpenImport');
        document.getElementById('importText').value = carried;
        click(window, '#runImport');
        await tick(window, 900);
        click(window, 'input[name="reviewDepth"][value="quick"]');
        await tick(window, 700);

        const risks = document.getElementById('scraped_issues_list').textContent;
        assert.match(risks, /Electrolyte concern/, 'the concern carries');
        assert.ok(!/2\.9/.test(risks), "yesterday's number does not");
        assert.equal(document.getElementById('catText').textContent, 'CAT 2', 'and it still scores');
        close();
    }

    // Today's bloods entered and still low: today's finding stands on its own, in today's
    // numbers, and the carried copy must not say it again in last review's words.
    {
        const { window, document, close } = await loadTool();
        click(window, '#btnOpenImport');
        document.getElementById('importText').value = carried;
        click(window, '#runImport');
        await tick(window, 900);
        click(window, 'input[name="reviewDepth"][value="quick"]');
        await tick(window, 700);
        type(window, 'bl_k', '2.8');
        await tick(window);

        generateNote(window);
        await tick(window);
        const note = document.getElementById('summary').value;
        assert.match(note, /Electrolyte concern - low K\+ 2\.8/, "today's finding is stated");
        assert.equal((note.match(/Electrolyte concern/g) || []).length, 1, 'and only once');
        close();
    }
});

test('saturation is read against the target the patient is managed to', async () => {
    const read = async (target, v) => {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'stepdownDate', '2026-08-20');
        type(window, 'adds', '1');
        await tick(window);
        if (target) { type(window, 'spo2_target', target); await tick(window); }
        type(window, 'b_spo2', String(v));
        await tick(window);
        const out = {
            cat: document.getElementById('catText').textContent,
            said: (document.getElementById('redFlagList').textContent + ' ' +
                   document.getElementById('amberFlagList').textContent + ' ' +
                   document.getElementById('bloods_checks_strip').textContent).replace(/\s+/g, ' ').trim()
        };
        close();
        return out;
    };

    // Unset reads against 94%. Not flagging at all is the failure being fixed, and a wrongly
    // flagged COPD patient is visible and self-correcting where silence corrects nothing.
    assert.equal((await read(null, 95)).cat, 'CAT 3');
    assert.match((await read(null, 93)).said, /below target 94%/, '93 is the early sign, named');
    assert.equal((await read(null, 93)).cat, 'CAT 3', 'but not yet a category');
    assert.equal((await read(null, 91)).cat, 'CAT 2', 'further down it is');

    // Under 88 is red for everyone, COPD included: at 87 there is very little window before
    // the dissociation curve steepens and small further falls mean large falls in PaO2.
    assert.equal((await read(null, 87)).cat, 'CAT 1');
    assert.equal((await read('88_92', 87)).cat, 'CAT 1', 'a lower target does not make 87 safe');

    // Inside the COPD target is where they are meant to be.
    for (const v of [88, 90, 92]) {
        assert.equal((await read('88_92', v)).cat, 'CAT 3', `${v} is at target`);
        assert.equal((await read('88_92', v)).said, '', 'and says nothing');
    }

    // Above it is the harm the lower target exists to avoid.
    const over = await read('88_92', 96);
    assert.match(over.said, /above target 88-92%, review oxygen/);
});

test('an SpO2 target is only written down when it was actually chosen', async () => {
    // Printing the assumed 94% would put a target in the record nobody set - and the next
    // reviewer would import it and inherit a wrong one on a COPD patient as though it had
    // been documented.
    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'b_spo2', '92');
        await tick(window);
        generateNote(window);
        await tick(window);
        assert.ok(!/SpO2 target/.test(document.getElementById('summary').value),
            'unset writes nothing');
        close();
    }

    let note;
    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'ptAge', '74');
        await tick(window);
        type(window, 'spo2_target', '88_92');
        await tick(window);
        generateNote(window);
        await tick(window);
        note = document.getElementById('summary').value;
        assert.match(note, /SpO2 target: 88-92%/, 'a chosen target is written down');
        close();
    }

    {
        const { window, document, close } = await loadTool();
        click(window, '#btnOpenImport');
        document.getElementById('importText').value = note;
        click(window, '#runImport');
        await tick(window, 900);
        assert.equal(document.getElementById('spo2_target').value, '88_92',
            'and comes back, or a COPD patient is silently re-assessed against 94% from day two');
        close();
    }
});

test('temperature is one ladder, and says what raised it', async () => {
    const read = async (t) => {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'stepdownDate', '2026-08-20');
        type(window, 'adds', '1');
        await tick(window);
        type(window, 'e_temp', String(t));
        await tick(window);
        const out = {
            cat: document.getElementById('catText').textContent,
            flags: (document.getElementById('redFlagList').textContent + ' ' +
                    document.getElementById('amberFlagList').textContent).replace(/\s+/g, ' ').trim()
        };
        close();
        return out;
    };

    // 38.5 exactly used to fall through the febrile rule, which tested >, and came out amber
    // through the infection gate instead - as a bare "Infection risk" with no reason attached
    // and the temperature mentioned nowhere at all.
    assert.equal((await read(37.9)).cat, 'CAT 3', 'below 38 is nothing');
    const low = await read(38.2);
    assert.equal(low.cat, 'CAT 2', 'a low-grade fever is amber');
    assert.match(low.flags, /Temp 38\.2/, 'and says so rather than raising a bare infection risk');
    assert.equal((await read(38.5)).cat, 'CAT 1', '38.5 is febrile, not a gap');
    assert.match((await read(38.5)).flags, /Febrile 38\.5/);
    assert.equal((await read(35.5)).cat, 'CAT 1', 'and the bottom rung is inclusive too');
    assert.equal((await read(35.6)).cat, 'CAT 3');
});

test('a released gate keeps its own weight, not a guessed one', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Renal concern - anuria',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);
    click(window, '#toggle_renal_anuria');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1',
        'anuria makes this gate red, not amber');

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    // A gate's weight depends on its details - a renal concern with anuria is red where the
    // same gate is otherwise amber - so assuming amber on release would quietly undercall
    // exactly the patients who can least afford it.
    assert.equal(document.getElementById('catText').textContent, 'CAT 1',
        'the released risk carries red across, not amber');
    assert.match(document.getElementById('redFlagList').textContent, /Renal concern - anuria/);
    close();
});

test('choosing the category in Quick Review is a decision, not an override', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'stepdownDate', '2026-08-18');
    type(window, 'adds', '5');   // computes CAT 1
    await tick(window);
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    assert.ok(document.getElementById('qr_discharge_prompt').hidden,
        'nothing is asked about discharge until the category is chosen');

    click(window, '#override_green');
    await tick(window);

    // Selecting CAT 3 over a computed CAT 1 is the steepest downgrade there is. In Full Review
    // that demands a typed reason; in Quick Review the tool has only seen the score and the
    // bloods, so there is nothing for the clinician to be overriding.
    assert.equal(document.getElementById('catText').textContent, 'CAT 3');
    assert.equal(document.getElementById('override_reason_box').style.display, 'none',
        'no reason is demanded');
    assert.equal(document.getElementById('override_downgrade_warn').style.display, 'none',
        'and no downgrade warning is raised');
    assert.match(document.getElementById('override_auto_hint').textContent, /score and bloods/,
        'the hint says what the tool actually looked at');

    // Time on the list is time since stepdown - patients join the list at stepdown - so the
    // question can carry the number rather than leaving it to be worked out.
    const discharge = document.getElementById('qr_discharge_prompt');
    assert.ok(!discharge.hidden, 'now the discharge question is asked');
    assert.match(discharge.textContent, /on the list - CAT 3/);
    assert.match(discharge.textContent, /can this patient be discharged/);
    assert.equal(document.getElementById('chk_discharge_alert').checked, false,
        'it asks and ticks nothing');
    close();
});

test('CAT 2 is not asked about discharge at all', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'stepdownDate', '2026-08-21');
    await tick(window);
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    // "Continue reviews, or discharge pending bloods?" at a day and a half puts the second
    // half of the sentence in the clinician's head. Discharge pending bloods should arrive as
    // a decision, not as the answer to a leading question.
    click(window, '#override_amber');
    await tick(window);
    assert.ok(document.getElementById('qr_discharge_prompt').hidden, 'CAT 2 says nothing');

    // CAT 1 says what it says plainly.
    click(window, '#override_red');
    await tick(window);
    const d = document.getElementById('qr_discharge_prompt');
    assert.ok(!d.hidden);
    assert.match(d.textContent, /CAT 1 - cannot be discharged today/);
    close();
});

test('an override sets the category without saying so in the note', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '1');
    await tick(window);

    // Upgrading with no reason typed used to write "Clinician override: CAT 1" into the risk
    // factors, announcing to every reader of the DMR that the category came out of a piece of
    // software and had been argued with. The selection still has to stand.
    click(window, '#override_red');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1', 'the override stands');
    generateNote(window);
    await tick(window);
    let note = document.getElementById('summary').value;
    assert.match(note, /ALERT Nursing Review Category - CAT 1/);
    assert.ok(!/Clinician override/i.test(note), 'and the note does not narrate itself');

    // A typed reason is the clinician's own words and does belong in the record.
    type(window, 'overrideNote', 'Deteriorating overnight per bedside nurse');
    await tick(window);
    generateNote(window);
    await tick(window);
    note = document.getElementById('summary').value;
    assert.match(note, /- Deteriorating overnight per bedside nurse/);
    assert.ok(!/Clinician override/i.test(note));
    close();
});

test('an override to CAT 2 is equally silent', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '1');
    await tick(window);
    click(window, '#override_amber');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 2');
    generateNote(window);
    await tick(window);
    assert.ok(!/Clinician override/i.test(document.getElementById('summary').value));
    close();
});

test('Full Review still demands a reason for a downgrade', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '5');
    await tick(window);
    click(window, '#override_green');
    await tick(window);
    assert.equal(document.getElementById('override_reason_box').style.display, 'block',
        'the override framing is intact where the tool considered every gate');
    close();
});

// --- Round trip: what one note says, the next one has to be able to read back -------------

const noteWith = (opts = {}) => [
    'ALERT CNS post ICU review - Physical review',
    'Patient: ABC | URN: ...123',
    'ICU Discharge Date: 18/08/2026',
    '',
    opts.bloods || 'Bloods (taken 20/08/2026 06:00): Hb 98, WCC 14.2, Cr 145, Mg 0.65',
    '',
    'PATIENT FACTORS:',
    ...(opts.factors || ['- Son visiting daily']),
    '',
    'IDENTIFIED ICU READMISSION RISK FACTORS:',
    ...(opts.risks || ['- Awaiting dietitian review']),
    '',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

const importNote = async (window, document, text) => {
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = text;
    click(window, '#runImport');
    await tick(window, 900);
};

test('both list sections survive the trip out to the note and back', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith());

    const factors = document.getElementById('patient_factors_list').textContent;
    const risks = document.getElementById('scraped_issues_list').textContent;
    assert.match(factors, /Son visiting daily/, 'patient factors come back into their own list');
    assert.match(risks, /Awaiting dietitian review/, 'and risks into theirs');
    assert.ok(!/Son visiting daily/.test(risks), 'neither lands in the other');

    // Both reach the note as the lines themselves. The "(carried N)" count is gone from the
    // tool: it read as clutter in the record.
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.match(note, /^- Son visiting daily$/m);
    assert.match(note, /^- Awaiting dietitian review$/m);
    assert.ok(!/carried/i.test(note), 'no carry count anywhere in the note');
    close();
});

test('a mitigated risk comes back mitigated, not live', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith({
        risks: ['- Renal concern (mitigated: known CKD and Cr/urine output around baseline)']
    }));

    // Carrying it to a gate would set that gate to Yes and turn a risk the previous reviewer
    // discounted into a live one - the mitigation destroyed by the act of reading the note.
    assert.equal(document.querySelector('#seg_renal .seg-btn.active'), null,
        'a mitigated line must not answer its gate');
    const row = document.querySelector('#scraped_issues_list .scraped-issue-row');
    assert.match(row.textContent, /mitigated: known CKD/, 'it keeps its reason');
    assert.match(row.textContent, /mitigated/, 'and is marked as discounted');

    generateNote(window);
    await tick(window);
    assert.match(document.getElementById('summary').value, /mitigated: known CKD/,
        'and it is still mitigated in the next note');
    close();
});

test('bloods import whether or not the note recorded when they were taken', async () => {
    // The note writes "Bloods (taken 20/08/2026 06:00):" whenever a collection time was
    // recorded, and the importer only ever matched a bare "Bloods:". Every note carrying a
    // time therefore lost its bloods in silence - previous values, trend arrows and every
    // trend-based rule with them.
    for (const bloods of ['Bloods (taken 20/08/2026 06:00): Hb 98, WCC 14.2, Cr 145',
                          'Bloods: Hb 98, WCC 14.2, Cr 145']) {
        const { window, document, close } = await loadTool();
        await importNote(window, document, noteWith({ bloods }));
        assert.equal(window.prevBloods.hb, '98', `previous Hb read from "${bloods.slice(0, 24)}..."`);
        assert.equal(window.prevBloods.cr_review, '145');
        assert.match(document.getElementById('prev_bl_hb').textContent, /98/, 'and shown on the field');
        close();
    }
});

test('a risk the tool works out for itself does not also arrive as text', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith({
        risks: [
            '- Low platelets Plts 12',
            '- Lactate 4.5',
            '- Age 82, increased risk of complications',
            '- Awaiting dietitian review'
        ]
    }));
    // These are re-evaluated every review from fields this same import fills, so scraping them
    // as text would put a second copy beside the one the rules are about to produce - and that
    // pair compounds at every subsequent review.
    type(window, 'ptAge', '82');
    type(window, 'bl_plts', '12');
    type(window, 'bl_lac_review', '4.5');
    await tick(window);

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.equal((note.match(/Low platelets/g) || []).length, 1, 'platelets stated once');
    assert.equal((note.match(/Lactate 4\.5/g) || []).length, 1, 'lactate stated once');
    assert.equal((note.match(/Age 82/g) || []).length, 1, 'age stated once');
    assert.match(note, /Awaiting dietitian review/, 'a genuine carried risk still comes across');
    close();
});

test('clearing for the next patient takes the carried-forward marks with it', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Respiratory concern - on oxygen, weaning slowly',
        '- Electrolyte concern - low K+ 2.9',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);
    assert.ok(document.querySelectorAll('.input-box.carried-forward').length >= 2,
        'the import marks the gates it answered');

    click(window, '#clearDataBtnTop');
    await tick(window);
    click(window, '#confirmClearData');
    await tick(window, 900);

    // The gate answers and the (Prev: ...) text were already cleared; the carried-forward
    // marks were not. That left the "Carried forward" badge and outline on a new patient's
    // form with the previous patient's own wording still stashed behind it.
    assert.equal(document.querySelectorAll('.input-box.carried-forward').length, 0,
        'no gate still wears the last patient\'s badge');
    assert.equal(document.querySelectorAll('[data-carried-from]').length, 0,
        'and none is still holding their clinical detail');
    assert.equal(document.querySelectorAll('[data-carried-raw]').length, 0);
    assert.equal(document.getElementById('ptName').value, '', 'the rest of the reset still works');
    close();
});

test('a list entry mirroring an assessment field is stated once, not twice', async () => {
    const { window, document, close } = await loadTool();
    // The importer fills ae_mobility/ae_diet *and* stages a list row carrying the same text.
    // Once the list started reaching the note, both arrived - the assessment line and a
    // bullet repeating it a few lines below.
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        'Mobility: assist x1 with frame',
        'Diet: full ward diet',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Awaiting dietitian review',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;

    assert.equal((note.match(/assist x1 with frame/g) || []).length, 1, 'mobility stated once');
    assert.equal((note.match(/full ward diet/g) || []).length, 1, 'diet stated once');
    // Both now live under PATIENT FACTORS rather than scattered through the assessment, and
    // the note writes them from their own fields - so a carried copy must not print beside
    // today's answer when the clinician updates one.
    const factorsAt = note.indexOf('PATIENT FACTORS:');
    assert.ok(factorsAt > -1 && note.indexOf('- Mobility: assist x1 with frame') > factorsAt,
        'mobility sits in the patient factors section');
    assert.ok(note.indexOf('- Diet: full ward diet') > factorsAt);
    assert.match(note, /- Awaiting dietitian review/, 'a genuine carried risk still comes through');
    close();
});

test('the note states each finding once, in the place that belongs to it', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    type(window, 'bl_k', '6.4');    // out of range: a check, and it drives a computed risk
    type(window, 'bl_plts', '12');  // a computed amber risk
    type(window, 'bl_inr', '3.2');  // a check with no target documented
    await tick(window);

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;

    // The value is already on the Bloods line; "Abnormal K+ 6.4" bulleted under it says
    // nothing the reader doesn't have.
    assert.match(note, /Bloods.*K 6\.4/, 'the value is on the bloods line');
    assert.ok(!/Abnormal K/.test(note), 'and not repeated as a bullet');

    // A computed risk belongs in the risk section, stated once.
    assert.equal((note.match(/Low platelets Plts 12/g) || []).length, 1, 'stated once');
    const risksAt = note.indexOf('IDENTIFIED ICU READMISSION RISK FACTORS');
    assert.ok(note.indexOf('Low platelets Plts 12') > risksAt, 'in the risk section');

    // A clotting check is not a readmission risk and not a patient factor, so it gets its own
    // line rather than a place among the risks.
    assert.match(note, /^Checks: .*INR 3\.2 - target not documented/m, 'checks get their own line');
    assert.ok(note.indexOf('Checks:') < risksAt, 'above the risk section');
    assert.ok(!/- INR 3\.2 - target not documented/.test(note), 'and not bulleted as a risk');
    close();
});

test('an issue row explains its own controls', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'manualIssueInput', 'Awaiting speech path review');
    click(window, '#btnAddIssue');
    await tick(window);

    const row = document.querySelector('#scraped_issues_list .scraped-issue-row');
    // "Delete" rather than "resolve": most of what sits here arrived from the previous note,
    // and resolved asserts a clinical claim - that something was dealt with - which is not
    // what clearing an inapplicable line means. Still reversible, hence the strikethrough.
    assert.equal(row.querySelector('.scraped-issue-resolve').textContent, 'delete', 'a word, not a bare checkbox');
    assert.ok(row.querySelector('.scraped-issue-edit-btn'), 'a pencil says the row can be edited');
    assert.match(document.getElementById('issues_count').textContent, /1 open/);

    // The pencil opens the same inline editor the text does.
    click(window, '#scraped_issues_list .scraped-issue-edit-btn');
    await tick(window);
    const editor = document.querySelector('#scraped_issues_list .scraped-issue-edit');
    assert.ok(editor, 'the pencil opens the editor');
    editor.value = 'Awaiting SLT review';
    editor.dispatchEvent(new window.Event('blur'));
    await tick(window);
    assert.match(document.querySelector('.scraped-issue-text').textContent, /Awaiting SLT review/);

    click(window, '#scraped_issues_list .scraped-issue-resolve');
    await tick(window);
    assert.equal(document.querySelector('.scraped-issue-resolve').textContent, 'undo');
    assert.ok(document.querySelector('.scraped-issue-row').classList.contains('resolved'),
        'deleting strikes the row through rather than removing it');
    assert.match(document.getElementById('issues_count').textContent, /1 deleted/);
    close();
});

test('the note cannot be generated until the review method is answered', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    await tick(window);

    // Nothing is pre-ticked, so the strip starts genuinely unanswered.
    assert.equal(document.querySelector('input[name="reviewModeType"]:checked'), null,
        'no review method is assumed on the clinician\'s behalf');

    click(window, '#btn_generate_summary');
    await tick(window);
    assert.equal(document.getElementById('summary').value, '', 'no note until the question is answered');
    assert.equal(document.getElementById('reviewMethodPrompt').style.display, 'flex', 'the question is asked instead');

    // Answering it resumes the click that raised it - the button does not need pressing twice.
    click(window, '#btn_method_chart');
    await tick(window);
    assert.equal(document.getElementById('reviewMethodPrompt').style.display, 'none');
    const note = document.getElementById('summary').value;
    assert.ok(note.length > 0, 'the note generates once the method is known');
    assert.match(note, /Chart review/, 'and it records the method that was chosen');
    close();
});

test('a review method already chosen on the strip is not asked about again', async () => {
    // The prompt asks for the reviewer's initials too, so with both answered up front there
    // is nothing left to interrupt for.
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, 'input[name="reviewModeType"][value="physical"]');
    click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
    await tick(window);

    click(window, '#btn_generate_summary');
    await tick(window);
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex', 'no interruption');
    assert.match(document.getElementById('summary').value, /Physical review/);
    close();
});

test('the review method does not carry over to the next patient', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewModeType"][value="chart"]');
    type(window, 'ptName', 'ABC');
    await tick(window);
    assert.equal(document.querySelector('input[name="reviewModeType"]:checked').value, 'chart');

    click(window, '#clearDataBtnTop');
    click(window, '#confirmClearData');
    await tick(window);

    assert.equal(document.querySelector('input[name="reviewModeType"]:checked'), null,
        'the next patient starts with the question open, not the last answer');
    close();
});

test('the heart rate reads as a sentence with and without a rhythm', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'c_hr', '88');
    type(window, 'c_nibp', '120/70');
    await tick(window);
    generateNote(window);
    await tick(window);

    assert.match(document.getElementById('summary').value, /C: HR 88, NIBP 120\/70/, 'no gap before the comma');

    type(window, 'c_hr_rhythm', 'AF');
    await tick(window);
    generateNote(window);
    await tick(window);
    assert.match(document.getElementById('summary').value, /C: HR 88 \(AF\), NIBP 120\/70/, 'the rhythm keeps its space');
    close();
});

test('a half-typed stepdown date does not raise the quick review prompt', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    // What a date input reports part-way through typing the year "2026".
    type(window, 'stepdownDate', '0202-01-01');
    await tick(window);
    assert.notEqual(document.getElementById('quickReviewPrompt').style.display, 'flex',
        'a year that cannot be real is a typo in progress, not a long-stay patient');

    // A real stepdown two days ago still offers it.
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    type(window, 'stepdownDate', twoDaysAgo);
    await tick(window);
    assert.equal(document.getElementById('quickReviewPrompt').style.display, 'flex', 'the real offer still works');
    close();
});

test('mobility levels read as prose, and a scraped one is not stacked twice', async () => {
    const { window, document, close } = await loadTool();
    click(window, '.quick-select[data-target="ae_mobility"][data-value="1x assist"]');
    await tick(window);
    assert.equal(document.getElementById('ae_mobility').value, '1x assist', 'lower case mid-sentence');

    // A note imported from before this change carries the old capitalisation. Clicking the
    // button for what is already recorded must not record it a second time.
    type(window, 'ae_mobility', '1x Assist');
    click(window, '.quick-select[data-target="ae_mobility"][data-value="1x assist"]');
    await tick(window);
    assert.equal(document.getElementById('ae_mobility').value, '1x Assist', 'the scraped entry stands alone');
    close();
});

test('a score with no A-E findings prints as a bare score, not under a heading', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    await tick(window);
    generateNote(window);
    await tick(window);

    let note = document.getElementById('summary').value;
    assert.match(note, /ADDS: 2/, 'the score is there');
    assert.ok(!/A-E ASSESSMENT:/.test(note), 'with no heading announcing an assessment that was not done');

    // Record something under A-E and the heading comes back.
    type(window, 'b_rr', '18');
    await tick(window);
    generateNote(window);
    await tick(window);
    note = document.getElementById('summary').value;
    assert.match(note, /A-E ASSESSMENT:/, 'the heading returns once there is an assessment');
    assert.match(note, /ADDS: 2/);
    assert.match(note, /B: RR 18/);
    close();
});

// --- Home screen icons ------------------------------------------------------
//
// The live tool and the pilot are the same origin serving the same commit, so the icon a
// saved shortcut gets is decided at runtime from the path. These tests hold that apart:
// the static tags in index.html must be the live tool's, and only the pilot path may
// change them.

test('the path picks the icon set, and anything unrecognised gets the live tool', () => {
    assert.equal(iconSetForPath('/alert-tool-testing/'), 'test');
    assert.equal(iconSetForPath('/alert-tool-testing/index.html'), 'test');
    assert.equal(iconSetForPath('/ALERT-Tool/'), 'alert');
    assert.equal(iconSetForPath('/'), 'alert', 'a local file or preview server is not the pilot');
});

test('the page ships installable as a web app', async () => {
    const { document, close } = await loadTool();
    assert.ok(document.querySelector('link[rel="manifest"]'), 'has a manifest');
    assert.ok(document.querySelector('link[rel="apple-touch-icon"]'), 'iOS ignores manifest icons');
    assert.ok(document.querySelector('meta[name="theme-color"]'), 'has a theme colour');
    // iOS will not take an SVG or a data: URI here, which is why the PNGs are committed.
    const apple = document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href');
    assert.match(apple, /\.png$/, 'apple-touch-icon must be a real PNG file');
    close();
});

test('the live tool keeps the teal icon', async () => {
    const { document, close } = await loadTool({ url: 'https://alert-project.github.io/ALERT-Tool/' });
    assert.equal(document.getElementById('linkManifest').getAttribute('href'), 'manifest.json');
    assert.match(document.getElementById('linkAppleIcon').getAttribute('href'), /alert-180\.png$/);
    assert.equal(document.getElementById('metaThemeColor').getAttribute('content'), '#0f766e');
    assert.equal(document.getElementById('metaAppTitle').getAttribute('content'), 'A! Tool',
        'the label sitting under the icon on a home screen');
    assert.ok(!/PILOT/.test(document.title), 'the live tool does not call itself a pilot');
    close();
});

test('the pilot swaps to the amber TEST icon and says so in the title', async () => {
    const { document, close } = await loadTool({ url: 'https://alert-project.github.io/alert-tool-testing/' });
    assert.equal(document.getElementById('linkManifest').getAttribute('href'), 'manifest-test.json');
    assert.match(document.getElementById('linkAppleIcon').getAttribute('href'), /test-180\.png$/);
    assert.match(document.getElementById('linkFavicon').getAttribute('href'), /test\.svg$/);
    assert.equal(document.getElementById('metaThemeColor').getAttribute('content'), '#f59e0b');
    assert.equal(document.getElementById('metaAppTitle').getAttribute('content'), 'A! Test',
        'the label sitting under the icon on a home screen');
    assert.match(document.title, /PILOT/, 'standalone mode hides the URL bar, so the title has to say it');
    close();
});

test('the version in the footer matches the one in the file banner', () => {
    // Two hand-maintained strings that mean the same thing. They went out of step once and
    // stayed that way through several releases, because only one of them is on screen.
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const stamps = [...html.matchAll(/ALERT (?:Nursing Risk Assessment )?Tool\s+(A[\d.]+)\s+\(([^)]+)\)/g)]
        .map(m => `${m[1]} (${m[2]})`);
    assert.equal(stamps.length, 2, 'banner comment and page footer');
    assert.equal(stamps[0], stamps[1], 'version and date must agree');
});

test('the DMR prompt asks for initials without demanding them', async () => {
    // A reminder, not a gate. A reviewer who would rather not name themselves has to be able
    // to write the note anyway, or the tool stops being usable at the one moment it matters -
    // and the handover line then carries no initials rather than a stub.
    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        await tick(window);
        click(window, '#btn_generate_summary');
        const prompt = document.getElementById('reviewMethodPrompt');
        assert.equal(prompt.style.display, 'flex', 'the prompt is raised');
        assert.notEqual(document.getElementById('review_prompt_initials').style.display, 'none',
            'and asks for initials, because none were entered');

        // Straight past it, naming nobody.
        click(window, '#btn_method_physical');
        await tick(window);
        assert.ok(document.getElementById('summary').value.length > 0, 'the note still generates');
        const handover = document.getElementById('handoverLine').value;
        assert.ok(!/--/.test(handover.split('.')[0]), `no stub initials: ${handover}`);
        assert.match(handover, /^\d+\/\d+ \d{2}:\d{2}\. PHYSICAL R\/V\./, 'date, time, then straight on');
        close();
    }

    // Answered, it signs the note and fills the strip field, so there is one reviewer value.
    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        await tick(window);
        generateNote(window, 'physical', 'cb');
        await tick(window);
        assert.equal(document.getElementById('reviewerInitials').value, 'cb',
            'written back to the strip, not held only in the dialog');
        assert.match(document.getElementById('handoverLine').value, /^\d+\/\d+ \d{2}:\d{2} CB\./,
            'and upper-cased into the handover line');
        close();
    }
});

test('an empty reviewer box is asked about every time, and Continue waves it past', async () => {
    // This was once suppressed after the first refusal, which made the prompt depend on state
    // nothing on screen showed: skipping the initials on one patient silenced it for the next
    // one too, unless Clear Data happened to have been pressed in between.
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
    await tick(window);

    generateNote(window);              // answers method, declines to give initials
    await tick(window);
    assert.ok(document.getElementById('summary').value.length > 0, 'the note is written');

    // A second patient in the same tab, without Clear Data in between.
    type(window, 'ptName', 'DEF');
    await tick(window);
    click(window, '#btn_generate_summary');
    assert.equal(document.getElementById('reviewMethodPrompt').style.display, 'flex',
        'still asked, because the box is still empty');
    assert.equal(document.getElementById('review_prompt_title').textContent, 'Initials for Excel handover',
        'and only about the initials, the method having been answered already');

    click(window, '#btn_prompt_continue');
    await tick(window);
    assert.ok(document.getElementById('summary').value.length > 0, 'Continue writes the note');
    assert.equal(document.getElementById('reviewerInitials').value, '', 'and names nobody');

    // Two letters end it for good.
    type(window, 'reviewerInitials', 'CB');
    await tick(window);
    click(window, '#btn_generate_summary');
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex',
        'nothing left to ask');
    close();
});

test('with the method already chosen, the prompt asks only for the initials', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    click(window, 'input[name="reviewModeType"][value="chart"]');
    await tick(window);

    click(window, '#btn_generate_summary');
    assert.equal(document.getElementById('reviewMethodPrompt').style.display, 'flex');
    assert.equal(document.getElementById('review_prompt_method').style.display, 'none',
        'the answered half is not asked again');
    assert.equal(document.getElementById('review_prompt_continue_actions').style.display, 'flex');

    document.getElementById('promptReviewerInitials').value = 'jd';
    click(window, '#btn_prompt_continue');
    await tick(window);
    assert.match(document.getElementById('handoverLine').value, /JD\. CHART R\/V\./,
        'the method already chosen is kept, not overwritten by the dialog');
    close();
});

test('the SpO2 target offers the default and the exception, and nothing in between', async () => {
    // An explicitly-chosen 94% and the default read identically and print identically, so a
    // third option only asked the reviewer to tell two identical states apart.
    const { window, document, close } = await loadTool();
    const opts = [...document.querySelectorAll('#spo2_target option')].map(o => o.value);
    assert.deepEqual(opts, ['', '88_92']);

    type(window, 'ptName', 'ABC');
    await tick(window);
    generateNote(window);
    await tick(window);
    assert.ok(!/SpO2 target/.test(document.getElementById('summary').value),
        'the default is never written down');
    close();
});

test('a note carrying the old 94% target imports as the default, not as nothing', async () => {
    // Notes written before the target became a two-way choice are still being scraped, and
    // 94% now means the same thing the default does.
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value =
        'Age: 70\nSpO2 target: 94%\nTime of review: 09:00\n';
    click(window, '#runImport');
    await tick(window, 900);
    assert.equal(document.getElementById('spo2_target').value, '',
        'no option to select, and the default is the right landing place');
    close();
});

test('a COPD patient at target still scores, and the calculator says so', async () => {
    // The total has to match the ward's observation chart, so the scale never changes - but a
    // patient sitting mid-target and scoring 2 at every set of obs is exactly the situation a
    // MODS exists for, and most of these patients have not got one.
    const { window, document, close } = await loadTool();
    const hint = () => document.getElementById('calc_spo2_target_hint').textContent;
    const setCalc = (v) => {
        const el = document.getElementById('calc_spo2');
        el.value = v;
        el.dispatchEvent(new window.Event('input', { bubbles: true }));
    };

    setCalc('90');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '2',
        'the standard scale, whatever the target - the obs chart says 2 and so must this');
    assert.equal(hint(), '', 'nothing to suggest until a lower target is set');

    type(window, 'spo2_target', '88_92');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '2', 'the score is unchanged by the target');
    assert.match(hint(), /within the 88-92% target but still scores 2/);
    assert.match(hint(), /MODS/, 'and names the paperwork that would stop it');

    // Below the target it is scoring for the right reason, so there is nothing to suggest.
    setCalc('86');
    await tick(window);
    assert.equal(hint(), '');

    // Nor once the modification actually exists.
    setCalc('90');
    await tick(window);
    assert.match(hint(), /MODS/);
    click(window, '#chk_use_mods');
    await tick(window);
    assert.equal(hint(), '', 'no point suggesting what is already in place');
    close();
});

test('the DMR prompt shows a row for each question still open, and titles itself to fit', async () => {
    // One question: the title asks it. Several: the title steps back to a heading and each row
    // carries its own label. Rows already answered are not shown at all.
    const shape = (document) => ({
        title: document.getElementById('review_prompt_title').textContent,
        initials: document.getElementById('review_prompt_initials').style.display !== 'none',
        bloods: document.getElementById('review_prompt_bloods').style.display !== 'none',
        method: document.getElementById('review_prompt_method').style.display !== 'none',
        writeNote: document.getElementById('review_prompt_continue_actions').style.display !== 'none'
    });

    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        await tick(window);
        click(window, '#btn_generate_summary');
        const s = shape(document);
        assert.equal(s.title, 'Helpful hints');
        assert.ok(s.initials && s.bloods && s.method, 'all three rows');
        assert.ok(!s.writeNote, 'the method buttons write the note');
        close();
    }

    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        type(window, 'reviewerInitials', 'CB');
        click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
        await tick(window);
        click(window, '#btn_generate_summary');
        const s = shape(document);
        assert.equal(s.title, 'How did you review this patient?');
        assert.ok(!s.initials && !s.bloods && s.method);
        close();
    }

    {
        const { window, document, close } = await loadTool();
        type(window, 'ptName', 'ABC');
        click(window, 'input[name="reviewModeType"][value="chart"]');
        click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
        await tick(window);
        click(window, '#btn_generate_summary');
        const s = shape(document);
        assert.equal(s.title, 'Initials for Excel handover',
            'the wording never implies a stored, signed record - it is one spreadsheet cell');
        assert.ok(s.initials && !s.method && s.writeNote);
        close();
    }
});

// --- The score the note reports ------------------------------------------------------------

test('the MODS checkbox records MODS, and the note reports it', async () => {
    // "MODS in place?" set only its own .checked. refreshAddsOverrideUI drives that box from
    // the hidden addsManual field, and the calculator's own change listener wrote to #adds the
    // instant the box moved - so the tick was undone on the same gesture that made it, and
    // every MODS patient's note went on printing an ADDS of 0.
    const { window, document, close } = await loadTool();
    const chk = document.getElementById('chk_use_mods');
    chk.checked = true;
    chk.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window);
    assert.equal(chk.checked, true, 'the box stays ticked');
    assert.equal(document.getElementById('addsManual').value, 'true', 'and moves the state behind it');

    type(window, 'mods_score', '4');
    type(window, 'mods_details', 'parameters modified');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '4', 'the score reaches what the rules read');

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.match(note, /MODS: 4 \(parameters modified\)/, 'the note reports MODS');
    assert.doesNotMatch(note, /^ADDS:/m, 'and not ADDS');
    assert.match(document.getElementById('handoverLine').value, /MODS 4\./);
    close();
});

test('clearing the form puts the MODS controls away for the next patient', async () => {
    // The clear reset the MODS state but not what it draws: the next patient opened with the
    // last one's MODS boxes on screen and a button saying the calculator was not applied.
    const { window, document, close } = await loadTool();
    click(window, '#btnAddsOverride');
    await tick(window);
    type(window, 'adds', '5');
    type(window, 'addsOverrideNote', 'HR<120');
    await tick(window);
    assert.equal(document.getElementById('mods_inputs').style.display, 'block', 'sanity: MODS is showing');

    click(window, '#clearDataBtnTop');
    click(window, '#confirmClearData');
    await tick(window);
    assert.equal(document.getElementById('adds_override_box').style.display, 'none');
    assert.equal(document.getElementById('mods_inputs').style.display, 'none');
    assert.equal(document.getElementById('btnAddsOverride').textContent, 'Enter MODS');
    assert.equal(document.getElementById('btnAddsOverride').getAttribute('aria-pressed'), 'false');
    assert.equal(document.getElementById('chk_use_mods').checked, false);
    assert.equal(document.getElementById('adds').value, '');
    close();
});

test('switching MODS off takes the MODS score with it', async () => {
    // With the calculator unused, the MODS number stayed in the score box and was then
    // reported as an ADDS - "Elevated ADDS 5" for a patient nobody had scored on ADDS.
    const { window, document, close } = await loadTool();
    click(window, '#btnAddsOverride');
    await tick(window);
    type(window, 'adds', '5');
    await tick(window);
    click(window, '#btnAddsOverride');
    await tick(window);
    assert.equal(document.getElementById('addsManual').value, 'false');
    assert.equal(document.getElementById('adds').value, '', 'the score box is empty');
    assert.equal(document.getElementById('atoe_adds').value, '', 'and so is its A-E twin');
    assert.doesNotMatch(document.getElementById('scraped_issues_list').textContent, /ADDS 5/);
    assert.equal(document.getElementById('catText').textContent, 'CAT 3');
    close();
});

test('switching MODS off hands the score back to a calculator that is in use', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'calc_rr', '30');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '3', 'sanity: the calculator scores');
    click(window, '#btnAddsOverride');
    await tick(window);
    type(window, 'adds', '6');
    await tick(window);
    click(window, '#btnAddsOverride');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '3', 'the calculator total, not the MODS 6');
    close();
});

test('the bloods grid shows units beside each range', async () => {
    const { document, close } = await loadTool();
    const range = id => document.getElementById(id).closest('.blood-item').querySelector('.range-subtext').textContent;
    assert.match(range('bl_k'), /mmol\/L/);
    assert.match(range('bl_hb'), /g\/L/);
    assert.match(range('bl_cr_review'), /µmol\/L/);
    assert.match(range('bl_aptt'), /\bs\)/);
    close();
});

test('an untouched calculator does not wipe a score that was entered', async () => {
    // runCalc fires for things outside the calculator - the MODS box, the SpO2 target - and
    // wrote its total through unconditionally. An empty calculator totals 0, so those wrote a
    // 0 over whatever the clinician had typed.
    const { window, document, close } = await loadTool();
    type(window, 'adds', '5');
    await tick(window);
    const target = document.getElementById('spo2_target');
    target.value = '88_92';
    target.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window);
    assert.equal(document.getElementById('adds').value, '5', 'the typed score survives');

    // A calculator that has actually been filled in still owns the score.
    type(window, 'calc_rr', '30');
    await tick(window);
    assert.equal(document.getElementById('adds').value, '3');
    close();
});

// --- Importing over a form that is not empty -----------------------------------------------

const twoPatientNote = (name, extras) => [
    'ALERT CNS post ICU review - Physical review',
    `Patient: ${name} | URN: ...123 | Location: 3A, Room: 24B`,
    ...(extras || []),
    '',
    'LINES, DRAINS, DEVICES & WOUNDS:',
    ...(extras ? ['- CVC - RIJ'] : ['- PIVC - left ACF']),
    '',
    'PATIENT FACTORS:',
    '- Mobility: 2x assist with sara steady',
    '- Diet: Sips water',
    '- Sleep: Poor',
    '- Psychological issues: Delirium',
    '',
    'IDENTIFIED ICU READMISSION RISK FACTORS:',
    '- None identified',
    '',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

test('the sections after the device list do not arrive as devices', async () => {
    // PATIENT FACTORS was missing from the device block's terminators, and it is the section
    // that follows the devices in every note the tool writes - so mobility, diet, sleep and the
    // psych answer were all read back as "Other Device".
    const { window, document, close } = await loadTool();
    await importNote(window, document, twoPatientNote('ABC', ['Age: 71']));
    const devices = [...document.querySelectorAll('.device-entry')]
        .map(e => `${e.dataset.type}: ${e.querySelector('.device-textarea')?.value || ''}`);
    assert.deepEqual(devices, ['CVC: RIJ'], 'only the device is a device');
    assert.equal(document.getElementById('ae_mobility').value, '2x assist with sara steady',
        'mobility still lands in its own field');
    assert.equal(document.getElementById('ae_diet').value, 'Sips water');
    close();
});

test('importing a second patient does not inherit the first', async () => {
    // The importer wrote only the fields its note mentioned, so everything the new note was
    // silent about - weight, allergies, PMH, the whole device list, the previous bloods, the
    // carried gates - stayed on screen under the second patient's name.
    const { window, document, close } = await loadTool();
    await importNote(window, document, twoPatientNote('ABC', [
        'Age: 71, Weight: 80kg', 'Allergies: Penicillin', 'GOC: For full active treatment'
    ]));
    assert.equal(document.getElementById('ptWeight').value, '80', 'first patient is loaded');

    click(window, '#btnOpenImport');
    document.getElementById('importText').value = twoPatientNote('XYZ');
    click(window, '#runImport');
    await tick(window, 300);
    assert.equal(document.getElementById('importOverwriteModal').style.display, 'flex',
        'a second import over a live form asks first');
    assert.equal(document.getElementById('ptName').value, 'ABC', 'and changes nothing until answered');

    click(window, '#confirmImportOverwrite');
    await tick(window, 900);
    assert.equal(document.getElementById('ptName').value, 'XYZ');
    assert.equal(document.getElementById('ptWeight').value, '', 'the first patient\'s weight is gone');
    assert.equal(document.getElementById('allergies_note').value, '');
    assert.equal(document.getElementById('goc_note').value, '');
    assert.deepEqual([...document.querySelectorAll('.device-entry')].map(e => e.dataset.type), ['PIVC'],
        'and their devices with them');
    close();
});

test('cancelling the overwrite keeps both the form and the pasted note', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, twoPatientNote('ABC', ['Age: 71']));

    click(window, '#btnOpenImport');
    document.getElementById('importText').value = twoPatientNote('XYZ');
    click(window, '#runImport');
    await tick(window, 300);
    click(window, '#cancelImportOverwrite');
    await tick(window, 300);

    assert.equal(document.getElementById('ptName').value, 'ABC', 'nothing was cleared');
    assert.equal(document.getElementById('importModal').style.display, 'flex', 'back at the import box');
    assert.match(document.getElementById('importText').value, /XYZ/, 'with the note still in it');
    close();
});

// --- Who did the review: team and grade -------------------------------------------------
//
// The team is Pre-Stepdown only, and hiding it is not enough on its own: a concealed ICU
// still prints "ICU CNS" at the head of a post-stepdown note, so these check the value is
// pushed back to ALERT rather than merely put out of sight.

const shown = (window, selector) => {
    const el = window.document.querySelector(selector);
    return !!el && !el.hidden && el.style.display !== 'none';
};

test('the reviewing team is offered Pre-Stepdown only, and forced back to ALERT on the way out', async () => {
    const { window, close } = await loadTool();
    assert.equal(shown(window, '#reviewTeamWrapper'), false, 'no team toggle on a post review');
    assert.equal(shown(window, '#btnRedcap'), true, 'REDCap is an ALERT activity, and this is ALERT');

    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    assert.equal(shown(window, '#reviewTeamWrapper'), true, 'offered pre-stepdown');

    click(window, 'input[name="reviewTeam"][value="ICU"]');
    await tick(window);
    assert.equal(shown(window, '#clinicianGradeToggle label[data-team="ALERT"]'), false, 'no CN in ICU');
    assert.equal(shown(window, '#clinicianGradeToggle label[data-team="ICU"]'), true, 'CNC is an ICU grade');
    assert.equal(shown(window, '#btnRedcap'), false,
        'alert_team has no code that would be true of an ICU reviewer, so the button goes');

    click(window, 'input[name="clinicianGrade"][value="CNC"]');
    click(window, 'input[name="reviewType"][value="post"]');
    await tick(window);
    assert.equal(window.document.querySelector('input[name="reviewTeam"]:checked').value, 'ALERT',
        'the team is reset, not just hidden');
    assert.equal(window.document.querySelector('input[name="clinicianGrade"]:checked').value, 'CNS',
        'a grade the new team does not hold falls back to the one they share');
    assert.equal(shown(window, '#btnRedcap'), true, 'and REDCap comes back');
    close();
});

test('an ICU CNC pre-stepdown review says so at the head of the note', async () => {
    const { window, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    click(window, 'input[name="reviewTeam"][value="ICU"]');
    await tick(window);
    click(window, 'input[name="clinicianGrade"][value="CNC"]');
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    await tick(window, 600);
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    const note = window.document.getElementById('summary').value;
    // Always a physical review in ICU, so the heading does not name a method.
    assert.equal(note.split('\n')[0], 'ICU CNC Pre-Stepdown Review');
    close();
});

// --- Quick Review section chips ----------------------------------------------------------
//
// Quick Review shuts the bloods panel and floats the calculator, so a card that holds six
// results looks exactly like one that holds none. The chips say what is on each card. What
// they must never do is promise more than the note goes on to print.

const chipText = (window, id) => window.document.getElementById(id).textContent;

test('the Quick Review chips report what each card is holding', async () => {
    const { window, close } = await loadTool();
    type(window, 'adds', '4');
    type(window, 'bl_k', '3.1');
    type(window, 'bl_cr_review', '180');
    await tick(window, 600);
    assert.equal(chipText(window, 'qrChipBloods'), '', 'silent in full review - nothing is hidden there');

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);
    assert.equal(chipText(window, 'qrChipAdds'), '✓ ADDS 4');
    assert.equal(chipText(window, 'qrChipBloods'), '✓ 2 results entered');
    assert.equal(chipText(window, 'qrChipDevices'), '', 'no lines, nothing to report');

    // The three quick buttons are an answer in themselves, not a count of zero.
    click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
    await tick(window, 600);
    assert.equal(chipText(window, 'qrChipBloods'), '✓ Nil significant');

    click(window, '[data-device-type="PIVC"]');
    await tick(window, 600);
    assert.equal(chipText(window, 'qrChipDevices'), '✓ 1 recorded');

    click(window, 'input[name="reviewDepth"][value="full"]');
    await tick(window, 700);
    assert.equal(chipText(window, 'qrChipAdds'), '', 'taken off on the way out');
    close();
});

test('the bloods chip never counts a result the note leaves out', async () => {
    const { window, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'bl_wcc', '14');
    type(window, 'bl_mg', '0.6');
    await tick(window, 600);
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);
    const claimed = Number(chipText(window, 'qrChipBloods').match(/(\d+)/)[1]);

    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    const line = window.document.getElementById('summary').value.split('\n').find(l => l.startsWith('Bloods'));
    const printed = line.split(': ')[1].split(', ').length;
    assert.equal(claimed, printed, `the chip claimed ${claimed}; the note printed ${printed} — "${line}"`);
    close();
});

// --- Pre-Stepdown: the category settles a duration, not a discharge -----------------------
//
// The Quick Review prompt used to run its Post-Stepdown wording whatever the review type, and
// calculateWardTime returns the literal string "(Pre-Stepdown)" as its time - so it asked
// "(Pre-Stepdown) on the list - CAT 3 - can this patient be discharged from ALERT?" about a
// patient who had not yet left the unit and was on no list to be discharged from.

test('a Pre-Stepdown category states how long ALERT will carry the patient, not whether to discharge', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '2');
    await tick(window);
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    const prompt = document.getElementById('qr_discharge_prompt');
    assert.ok(prompt.hidden, 'still nothing said until the category is chosen');

    const ladder = [['#override_green', 'CAT 3 - up to 24h on the ALERT list after stepdown.'],
                    ['#override_amber', 'CAT 2 - up to 48h on the ALERT list after stepdown.'],
                    ['#override_red', 'CAT 1 - up to 72h on the ALERT list after stepdown.']];
    for (const [btn, expected] of ladder) {
        click(window, btn);
        await tick(window);
        assert.ok(!prompt.hidden, `${btn} says something`);
        assert.equal(prompt.textContent.trim(), expected);
    }

    // CAT 2's silence Post-Stepdown exists to avoid leading a discharge decision. There is no
    // discharge decision here to lead, so all three categories speak.
    assert.ok(!/discharge/i.test(prompt.textContent), 'discharge is not a Pre-Stepdown question');
    assert.ok(!/Pre-Stepdown\) on the list/.test(prompt.textContent),
        'and the time-on-list placeholder never reaches the sentence');
    close();
});

test('the Quick Review hint is silent while it would only repeat the category above it', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'adds', '5');   // computes CAT 1
    await tick(window);
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);

    const hint = document.getElementById('override_auto_hint');
    assert.equal(hint.textContent, '', 'nothing chosen yet - the category shown above IS the calculated one');

    click(window, '#override_red');
    await tick(window);
    assert.equal(hint.textContent, '', 'agreeing with the tool leaves nothing between them');

    // Once they part company the hint is the only surviving record of what the tool made of
    // the score and the bloods, so that is when it speaks.
    click(window, '#override_green');
    await tick(window);
    assert.match(hint.textContent, /CAT 1.*score and bloods/);
    close();
});

// --- ICU medical rounding: a referral is not an entry on a list --------------------------

test('an ICU reviewer is told to ring the ALERT CN, and the note says the referral is outstanding', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    click(window, 'input[name="reviewTeam"][value="ICU"]');
    await tick(window);
    click(window, 'input[name="clinicianGrade"][value="CNC"]');
    type(window, 'ptName', 'ABC');
    await tick(window);

    assert.equal(shown(window, '#icu_rounding_call_prompt'), false, 'nothing asked for until rounding is wanted');

    click(window, '#seg_medical_rounding_prestepdown .seg-btn[data-value="true"]');
    await tick(window, 600);
    assert.equal(shown(window, '#icu_rounding_call_prompt'), true);
    assert.match(document.getElementById('icu_rounding_call_prompt').textContent, /29461/);

    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    let note = document.getElementById('summary').value;
    assert.match(note, /- Referred for ALERT medical rounding - ALERT CN to be contacted\./);
    assert.ok(!/added to ALERT medical rounding list/.test(note),
        'an ICU CNC cannot add anyone to the POC list, so the note does not say they did');

    // The same answer from an ALERT reviewer, who holds the list themselves.
    click(window, 'input[name="reviewTeam"][value="ALERT"]');
    await tick(window, 600);
    assert.equal(shown(window, '#icu_rounding_call_prompt'), false, 'ALERT staff have the list in front of them');
    click(window, '#btn_generate_summary');
    await tick(window, 600);
    note = document.getElementById('summary').value;
    assert.match(note, /- Patient added to ALERT medical rounding list for further review\./);
    close();
});

test('the Pre-Stepdown rounding toggle reaches the note at all', async () => {
    // seg_medical_rounding_prestepdown was not in segmentedInputs and never touched
    // chk_medical_rounding, so pressing Yes highlighted a button and changed nothing:
    // the answer reached neither the plan nor the note.
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    type(window, 'ptName', 'ABC');
    await tick(window);
    click(window, '#seg_medical_rounding_prestepdown .seg-btn[data-value="true"]');
    await tick(window, 600);
    assert.equal(document.getElementById('chk_medical_rounding').checked, true,
        'the buttons write through to the checkbox every other reader looks at');
    assert.match(document.getElementById('followUpInstructions').textContent, /Medical Rounding/i);

    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    assert.match(document.getElementById('summary').value, /medical rounding/i);
    close();
});

test('the two Quick Review lists say what belongs on them', async () => {
    // "Patient Factors" and "Readmission Risks" is the whole of the distinction on screen, and
    // which list a line belongs on is not self-evident from those two words. jsdom has no
    // layout engine, so what is testable here is that the hint exists, says the right thing,
    // and can be reached without a mouse - the appearance is style.css's business.
    const { window, document, close } = await loadTool();
    const factors = document.querySelector('#patient_factors_wrapper .card-title');
    const risks = document.querySelector('#scraped_risks_wrapper .card-title');

    assert.match(factors.dataset.hint, /[Mm]obility.*bowels.*diet.*PICS/,
        'names the kinds of thing that go on it');
    assert.ok(!/risk/i.test(factors.dataset.hint.split(' - ')[0]),
        'and leads with what it is, not with what it is not');
    assert.match(risks.dataset.hint, /back to ICU/);

    assert.equal(factors.getAttribute('tabindex'), '0', 'reachable by keyboard and by tap');
    assert.equal(risks.getAttribute('tabindex'), '0');
    close();
});

// --- hidden means hidden ------------------------------------------------------------------
//
// In a real browser the [hidden] rule comes from the UA stylesheet, so any author rule setting
// display outranks it: .checks-strip { display: flex } left an element the JS had correctly
// marked hidden on screen as an empty dashed box under Readmission Risks. style.css now carries
// one !important guard for the whole document.
//
// This cannot be tested by rendering. jsdom resolves [hidden] to display:none whatever the
// author stylesheet says - the exact opposite of the browser - so a test that loads the sheet
// and reads getComputedStyle passes with the guard deleted. Checking the source is all that is
// honestly available, so that is what this does.

test('the stylesheet keeps its guard on the hidden attribute', () => {
    const css = readFileSync(new URL('../src/css/style.css', import.meta.url), 'utf8');
    assert.match(css, /^\[hidden\] \{ display: none !important; \}$/m,
        'without this, any class setting display puts a hidden element back on screen');

    // Six of these were written one at a time, each after the bug was found again. They are
    // harmless now but they are also the record of how often this recurs - if one is ever the
    // only guard left, the global rule has gone.
    assert.ok((css.match(/\[hidden\]\s*\{\s*display:\s*none/g) || []).length >= 2,
        'the per-class guards are still there behind it');
});

// --- Patient Factors: carried in, or not there at all --------------------------------------
//
// Full Review asks every one of these questions in the A-E panel - mobility, diet, nutrition,
// PICS, sleep, psych - and buildPatientFactors() prints them under PATIENT FACTORS: from those
// fields, with or without this card. So the card's only job in Full Review is showing what the
// last note carried in, and an empty one is an invitation to record the same thing twice.

test('the Patient Factors card appears in Full Review only when something was carried in', async () => {
    const { window, document, close } = await loadTool();
    const card = document.getElementById('patient_factors_wrapper');
    type(window, 'ptName', 'ABC');
    await tick(window, 600);
    assert.equal(card.hidden, true, 'nothing scraped, so no card');

    // Quick Review has no A-E panel, which is the whole reason the list exists there.
    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 700);
    assert.equal(card.hidden, false, 'always offered in Quick Review');

    click(window, 'input[name="reviewDepth"][value="full"]');
    await tick(window, 700);
    assert.equal(card.hidden, true, 'and taken away again on the way out');
    close();
});

test('factors carried in from the last note are shown, not just printed', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'PATIENT FACTORS:',
        '- Mobility: 2x assist',
        '- Awaiting dietitian review',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- None identified',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    const card = document.getElementById('patient_factors_wrapper');
    assert.equal(card.hidden, false, 'the card comes back with the lines it is holding');
    assert.match(card.textContent, /Awaiting dietitian review/);

    // A field-backed factor goes to both: into ae_mobility, which is where the next note
    // regenerates it from, and onto the list, so the card shows the context the patient
    // arrived with rather than a half of it.
    assert.equal(document.getElementById('ae_mobility').value, '2x assist');
    assert.match(document.getElementById('patient_factors_list').textContent, /Mobility: 2x assist/);

    // And each reaches today's note once. Mobility is printed from its field by
    // buildPatientFactors and held back from the list by MIRRORS_AN_ASSESSMENT_FIELD; the
    // free-text line has no field to be printed from, so the list is what carries it.
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    const note = document.getElementById('summary').value;
    assert.match(note, /- Awaiting dietitian review/);
    assert.equal((note.match(/Mobility: 2x assist/g) || []).length, 1,
        'carried once, printed once');
    close();
});

test('the rhythm follow-up appears only for an irregular rhythm, and clears when it stops', async () => {
    const { window, document, close } = await loadTool();
    const wrapper = document.getElementById('hr_rhythm_new_wrapper');
    type(window, 'ptName', 'ABC');
    await tick(window);
    assert.equal(wrapper.style.display, 'none', 'nothing asked about a rhythm nobody has described');

    type(window, 'c_hr_rhythm', 'Irregular');
    await tick(window, 600);
    assert.equal(wrapper.style.display, 'block');

    click(window, '#seg_c_hr_rhythm_new .seg-btn[data-value="true"]');
    await tick(window, 600);
    assert.match(document.getElementById('amberFlagList').textContent, /New irregular rhythm/);

    // Correcting the rhythm has to take the answer with it. Otherwise a Yes goes on scoring
    // from a control that is no longer on screen to correct it in.
    type(window, 'c_hr_rhythm', 'Regular');
    await tick(window, 600);
    assert.equal(wrapper.style.display, 'none');
    assert.ok(!/New irregular rhythm/.test(document.getElementById('amberFlagList').textContent),
        'and it stops counting');
    close();
});

test('typing increased WOB opens the respiratory gate and says why', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    click(window, '.quick-select[data-target="b_wob"][data-value="Increased"]');
    await tick(window, 900);

    assert.ok(document.querySelector('#seg_resp_concern .seg-btn[data-value="true"]').classList.contains('active'),
        'the gate opens, so the inference is visible and can be overruled');
    assert.match(document.getElementById('amberFlagList').textContent,
        /Respiratory concern - increased work of breathing/,
        'and the risk carries the reason rather than firing bare');
    close();
});

// --- Readmission Risks in Full Review ------------------------------------------------------
//
// The card was hidden outside Quick Review by a blanket CSS rule while the importer went on
// staging carried risks into it and the note went on printing them, marked "(carried 2)" -
// which asserts they were looked at today. The nudge told the reviewer to edit or delete them,
// and the rows it meant were not on the page. No test caught it because jsdom applies no CSS.

test('the Readmission Risks card is on the page in Full Review whenever it is holding something', async () => {
    const { window, document, close } = await loadTool();
    const card = document.getElementById('scraped_risks_wrapper');
    type(window, 'ptName', 'ABC');
    await tick(window, 600);
    assert.equal(card.hidden, true, 'nothing carried, nothing to check - Full Review raises its risks through the gates');

    // The checks strip lives inside this card, so it was invisible in Full Review for the same
    // reason. An SpO2 below target is a check, not a risk, and it brings the card with it.
    type(window, 'b_spo2', '92');
    await tick(window, 700);
    assert.equal(card.hidden, false, 'a check is enough to bring it back');
    assert.match(document.getElementById('bloods_checks_strip').textContent, /SpO2 92%/);

    type(window, 'b_spo2', '');
    await tick(window, 700);
    assert.equal(card.hidden, true);

    click(window, 'input[name="reviewDepth"][value="quick"]');
    await tick(window, 800);
    assert.equal(card.hidden, false, 'and Quick Review keeps it unconditionally');
    close();
});

test('a risk carried into a Full Review is on screen before it is in the note', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    await tick(window, 500);
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Difficult IV access, discussed with vascular access team',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 300);
    // A9.3: importing over a form that already holds a patient asks before clearing it.
    click(window, '#confirmImportOverwrite');
    await tick(window, 900);

    const card = document.getElementById('scraped_risks_wrapper');
    assert.equal(card.hidden, false, 'the card carrying the line is on the page');
    assert.match(card.textContent, /Difficult IV access/);
    assert.match(document.getElementById('noticeRegion').textContent, /from the last note/,
        'and the nudge now points at something the reviewer can reach');

    // The note prints it, which is a claim that it was reviewed today. That claim is only
    // honest if the row was visible while it was being made.
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    assert.match(document.getElementById('summary').value, /^- Difficult IV access, discussed with vascular access team$/m);
    close();
});

// --- Anticoagulation and VTE, one field ----------------------------------------------------
//
// They are mutually exclusive in practice - a patient on warfarin is not also on prophylactic
// enoxaparin - so the second box was empty on every review and read as an unanswered question.
// Neither ever drove a rule. What has to survive the merge is the round trip: notes written
// before it say "Anticoagulation:" or "VTE Prophylaxis:", and a patient reviewed the day before
// this shipped must not lose the line at changeover.

test('anticoagulation and VTE are one field, and the note prints one line', async () => {
    const { window, document, close } = await loadTool();
    assert.equal(document.getElementById('vte_prophylaxis_note'), null, 'the second box is gone');

    type(window, 'ptName', 'ABC');
    type(window, 'anticoag_note', 'Enoxaparin 40mg daily');
    type(window, 'infusions_note', 'Nil');
    await tick(window, 600);
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);

    const note = document.getElementById('summary').value;
    assert.match(note, /^Anticoagulation \/ VTE: Enoxaparin 40mg daily$/m);
    assert.ok(!/^VTE Prophylaxis:/m.test(note), 'and only one line for it');
    close();
});

test('an older note carrying both lines brings both back into the one field', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'Anticoagulation: Warfarin, INR 2.4',
        'VTE Prophylaxis: TEDs',
        'Infusions: Nil',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- None identified',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    const prev = document.getElementById('prev_anticoag').textContent;
    assert.match(prev, /Warfarin, INR 2\.4/);
    assert.match(prev, /TEDs/, 'the prophylaxis line is not dropped just because its box has gone');

    // And the sections below the medication block are still not read back as devices.
    assert.ok(![...document.querySelectorAll('#devices-container .device-entry')]
        .some(d => /VTE|Anticoag/i.test(d.textContent)),
        'a labelled medication line never becomes an Other Device');
    close();
});

test('the handover line omits the score rather than stubbing it', async () => {
    // Same reasoning as the initials: this line is pasted into a shared sheet that is read by
    // scanning down a column, and "ADDS --" occupies the space of a score while saying nothing.
    // A reader cannot tell a patient nobody scored from one scored at zero, and the dashes look
    // enough like data to stop them asking.
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    await tick(window, 600);
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);

    const line = document.getElementById('handoverLine').value;
    assert.ok(!/--/.test(line), `no stub anywhere on the line: ${line}`);
    assert.ok(!/ADDS/.test(line), 'and no empty ADDS heading either');
    assert.match(line, /PHYSICAL R\/V\./, 'the rest of the line is unchanged');

    // A real zero is a real score and still prints - that is the case the dashes were hiding.
    type(window, 'adds', '0');
    await tick(window, 600);
    click(window, '#btn_generate_summary');
    await tick(window, 600);
    assert.match(document.getElementById('handoverLine').value, /ADDS 0\./);
    close();
});

// --- A carried risk and today's assessment are one finding, not two ------------------------
//
// A risk the previous note recorded as mitigated bypasses the gates on import - carrying it to
// a gate would turn a discounted risk back into a live one - so it stages as a list entry. When
// today's assessment reaches the same risk the rules write their own copy, and the note printed
// both.

test('a mitigated infection line is not carried in; today\'s assessment writes its own', async () => {
    // The rules re-read infection from today's markers and score, so yesterday's mitigated line
    // carried in beside today's read as one risk written twice, with two scores that disagreed.
    const { window, document, close } = await loadTool();
    await importNote(window, document, [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Infection risk (mitigated: infection markers downtrending, ADDS 2) (carried 2)',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n'));
    assert.ok(!/Infection risk/.test(document.getElementById('scraped_issues_list').textContent),
        'not staged on the list');

    click(window, '#seg_infection .seg-btn[data-value="true"]');
    await tick(window, 400);
    click(window, '#seg_infection_downtrend .seg-btn[data-value="true"]');
    await tick(window, 400);
    type(window, 'adds', '1');
    await tick(window, 700);

    generateNote(window, 'physical', 'CB');
    await tick(window, 700);
    const note = document.getElementById('summary').value;
    const infectionLines = note.split('\n').filter(l => /Infection risk/i.test(l));
    assert.deepEqual(infectionLines, ['- Infection risk (mitigated: infection markers downtrending, ADDS 1)']);
    assert.ok(!/carried/i.test(note));
    close();
});

test('a note that has been through DMR is read however its bullets and brackets came back', async () => {
    // Casey's example: the dashes gone, zero-width spaces in their place, and the mitigated
    // line tidied by hand to "(mitigated):". Read only by its dashes, the section imported empty.
    const zw = '​';
    const { window, document, close } = await loadTool();
    await importNote(window, document, [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        `${zw}Respiratory concern: Oxygen requirement - 4LNP`,
        `${zw}Infection risk (mitigated): infection markers downtrending, ADDS 1`,
        `${zw}Comorbidities: HTN, likely undx diabetes (carried 2)`,
        `${zw}Infection risk (mitigated): infection markers downtrending, ADDS 2) (carried 2)`,
        `${zw}Renal concern (mitigated: known CKD and Cr/urine output around baseline)`,
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n'));

    assert.ok(document.querySelector('#seg_resp_concern .seg-btn[data-value="true"]').classList.contains('active'),
        'the respiratory concern still reaches its gate');
    const list = document.getElementById('scraped_issues_list').textContent;
    assert.match(list, /Comorbidities: HTN, likely undx diabetes/);
    assert.ok(!/Infection risk/.test(list), "yesterday's infection lines, both copies, are not carried");
    assert.match(list, /Renal concern \(mitigated: known CKD/,
        'a mitigation the rules cannot re-read from numbers still comes back');
    assert.ok(!/carried/i.test(list));
    close();
});

test('after-hours is never carried as text, however the last note spelt it', async () => {
    // It is worked out from the stepdown date every review and drops off after 24 hours. A
    // spelling the importer did not recognise staged it as plain text instead, and it then
    // rode along on the list indefinitely.
    for (const line of ['Discharged after-hours', 'Discharged after‑hours', 'Discharged after hours']) {
        const { window, document, close } = await loadTool();
        await importNote(window, document, [
            'ALERT CNS post ICU review - Physical review',
            'Patient: ABC | URN: ...123',
            'ICU Discharge Date: 01/08/2026',
            '',
            'IDENTIFIED ICU READMISSION RISK FACTORS:',
            `- ${line}`,
            '',
            'PLAN:',
            '- ALERT nursing post ICU reviews continue.'
        ].join('\n'));
        assert.ok(!/after.hours/i.test(document.getElementById('scraped_issues_list').textContent), line);
        generateNote(window, 'physical', 'CB');
        await tick(window, 600);
        const note = document.getElementById('summary').value;
        const risks = note.slice(note.indexOf('IDENTIFIED ICU READMISSION'), note.indexOf('PLAN:'));
        assert.ok(!/after.hours/i.test(risks), `${line}: not in the note well past 24 hours`);
        close();
    }
});

test('a reason for admission over several lines comes back whole', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'Time of review: 09:00',
        'ICU Discharge Date: 01/08/2026',
        '',
        'ICU LOS: 3 days',
        'Reason for ICU Admission: Elective AVR + CABG x3',
        'Complicated by post-op AF and return to theatre for bleeding',
        '',
        'ALERT Nursing Review Category - CAT 2'
    ].join('\n'));
    assert.equal(document.getElementById('ptAdmissionReason').value,
        'Elective AVR + CABG x3\nComplicated by post-op AF and return to theatre for bleeding');
    close();
});

// --- The handover line says each thing once ------------------------------------------------

test('the handover line does not repeat a blood a risk already quotes', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'bl_mg', '0.5');
    type(window, 'bl_na', '132');
    await tick(window, 700);
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    const line = document.getElementById('handoverLine').value;
    assert.match(line, /low Mg 0\.5/, 'the risk names it');
    assert.match(line, /Bloods: Na 132\./, 'the bloods list only what no risk names');
    assert.equal(line.match(/Mg 0\.5/g).length, 1, line);
    close();
});

test('a mitigated line is not handed over as a risk', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Renal concern (mitigated: known CKD and Cr/urine output around baseline)',
        '- Awaiting dietitian review',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n'));
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    const line = document.getElementById('handoverLine').value;
    assert.match(line, /Awaiting dietitian review/);
    assert.ok(!/mitigated|Renal/i.test(line), line);
    assert.match(document.getElementById('summary').value, /Renal concern \(mitigated: known CKD/,
        'the note still records it');
    close();
});

// --- Pre-Stepdown is always a physical review ----------------------------------------------

test('a pre-stepdown review cannot be a chart review, and the handover line says where the patient is', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    assert.equal(document.getElementById('reviewModeTypeWrapper').style.display, 'none', 'no method to choose');
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, '#seg_bloods_status .seg-btn[data-value="nil_sig"]');
    await tick(window, 600);
    click(window, '#btn_generate_summary');
    await tick(window, 600);
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex', 'and nothing asked');
    const line = document.getElementById('handoverLine').value;
    assert.match(line, /PRE-STEPDOWN \(IN ICU\)\./);
    assert.ok(!/R\/V/.test(line), `it must not read as a ward review: ${line}`);

    // Back to Post-Stepdown: the method set on the way in was not anyone's answer.
    click(window, 'input[name="reviewType"][value="post"]');
    await tick(window);
    assert.equal(document.getElementById('reviewModeTypeWrapper').style.display, '');
    assert.equal(document.querySelector('input[name="reviewModeType"]:checked'), null);
    close();
});

test('an ICU pre-stepdown review is never asked how the patient was reviewed', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    click(window, 'input[name="reviewTeam"][value="ICU"]');
    await tick(window);
    click(window, 'input[name="clinicianGrade"][value="CNC"]');
    type(window, 'ptName', 'ABC');
    // Even with the radios blanked behind the form's back.
    document.querySelectorAll('input[name="reviewModeType"]').forEach(r => r.checked = false);
    await tick(window);
    click(window, '#btn_generate_summary');
    assert.equal(document.getElementById('review_prompt_method').style.display, 'none',
        'no method row - neither the buttons nor the question');
    assert.notEqual(document.getElementById('review_prompt_title').textContent, 'How did you review this patient?');
    close();
});

// --- Bloods asked about in the DMR dialog ---------------------------------------------------

test('empty bloods are asked about once, and the answer is the Bloods card\'s own', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, 'input[name="reviewModeType"][value="physical"]');
    await tick(window);

    click(window, '#btn_generate_summary');
    assert.equal(document.getElementById('reviewMethodPrompt').style.display, 'flex');
    assert.equal(document.getElementById('review_prompt_title').textContent, 'No bloods entered');
    click(window, '.prompt-bloods-status[data-value="improving"]');
    click(window, '#btn_prompt_continue');
    await tick(window, 600);
    assert.ok(document.querySelector('#seg_bloods_status .seg-btn[data-value="improving"]').classList.contains('active'));
    assert.match(document.getElementById('summary').value, /Bloods: Improving trend/);
    assert.match(document.getElementById('handoverLine').value, /Bloods improving\./);
    close();
});

test('waving the bloods question past still writes the note, and it is not asked again', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, 'input[name="reviewModeType"][value="physical"]');
    await tick(window);
    click(window, '#btn_generate_summary');
    click(window, '#btn_prompt_continue');
    await tick(window, 600);
    assert.ok(document.getElementById('summary').value.length > 0);
    click(window, '#btn_generate_summary');
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex', 'regenerating does not nag');
    close();
});

test('"Enter bloods" goes to the card instead of writing the note', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, 'input[name="reviewModeType"][value="physical"]');
    await tick(window);
    click(window, '#btn_generate_summary');
    click(window, '#btn_prompt_bloods_enter');
    await tick(window);
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex');
    assert.equal(document.getElementById('summary').value, '', 'no note yet');
    assert.ok(document.getElementById('panel_bloods').classList.contains('open'));
    close();
});

test('bloods already entered, or answered, are not asked about', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    type(window, 'reviewerInitials', 'CB');
    click(window, 'input[name="reviewModeType"][value="physical"]');
    type(window, 'bl_wcc', '8');
    await tick(window);
    click(window, '#btn_generate_summary');
    assert.notEqual(document.getElementById('reviewMethodPrompt').style.display, 'flex');
    close();
});

test('"Not required" leaves bloods out of the note and the handover line', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'ptName', 'ABC');
    click(window, '#seg_bloods_status .seg-btn[data-value="no_comment"]');
    await tick(window, 600);
    generateNote(window, 'physical', 'CB');
    await tick(window, 600);
    assert.ok(!/Bloods/i.test(document.getElementById('summary').value), 'bloods not mentioned in the note');
    assert.ok(!/Bloods/i.test(document.getElementById('handoverLine').value), 'nor on the handover line');
    close();
});

// A note typed straight into DMR, with the tool's headings in its own order: PATIENT FACTORS
// above Bloods and Lines. The factors section used to run on to IDENTIFIED and brought every
// blood result and device into the list. Shortened from a real report, de-identified.
const HAND_WRITTEN_NOTE = [
    'ALERT CNS Pre-Stepdown Review',
    'Time of review: 0200Hrs',
    'ICU LOS: 4 days',
    'ALERT Nursing Review Category - CAT 1',
    'PMH:',
    '-ESRF - Anuric on PD',
    '-T2DM',
    'A-E ASSESSMENT:',
    'ADDS = 1',
    'B: RR 15-20, SpO2 100%, 4LNP',
    'PATIENT FACTORS:',
    '- Normal D+F',
    '- 1.5L Fluid Restriction.',
    'Bloods (11/10/2026 0716Hrs):',
    'Hb 117,',
    'K 3.7',
    'LINES, DRAINS, DEVICES & WOUNDS:',
    '- PICC - R) Forearm - inserted 8/10/26',
    'IDENTIFIED ICU READMISSION RISK FACTORS:',
    '- Discharged after-hours',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

const factorRows = document => [...document.querySelectorAll('#patient_factors_list .scraped-issue-text')]
    .map(e => e.textContent);

test('patient factors stop at the next heading, whatever order the note is in', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'importText', HAND_WRITTEN_NOTE);
    click(window, '#runImport');
    await tick(window);
    assert.deepEqual(factorRows(document), ['Normal D+F', '1.5L Fluid Restriction.']);
    close();
});

test('a note the tool did not write says so until the note is generated', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'importText', HAND_WRITTEN_NOTE);
    click(window, '#runImport');
    await tick(window);
    const region = document.getElementById('noticeRegion');
    assert.ok(!region.hidden && /Non-standard ALERT note imported/.test(region.textContent));

    generateNote(window, 'physical', 'CB');
    await tick(window);
    assert.ok(!/Non-standard/.test(region.textContent), 'gone once the note is generated');
    close();
});

test('wrapped factor lines are rejoined, bare subheadings dropped, and a tool note raises no warning', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'importText', [
        'Time of review: 10:00',
        'ALERT Nursing Review Category - CAT 1',
        'A-E ASSESSMENT:',
        'ADDS: 4',
        'LINES, DRAINS, DEVICES & WOUNDS:',
        '- PIVC - L) hand - inserted 12/10/26',
        'PATIENT FACTORS:',
        '- Sleep: No sleep issues identified',
        '- Hx:',
        '- CVA following cessation of',
        'anticoagulation for lung biopsy',
        '- Cardiomyopathy - EF recovered to',
        '50-55% 2021',
        '- COPD',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Discharged after-hours',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n'));
    click(window, '#runImport');
    await tick(window);
    // "identified" inside an item used to end the section there, losing everything after it.
    assert.deepEqual(factorRows(document), [
        'CVA following cessation of anticoagulation for lung biopsy',
        'Cardiomyopathy - EF recovered to 50-55% 2021',
        'COPD'
    ]);
    assert.ok(!/Non-standard/.test(document.getElementById('noticeRegion').textContent));
    close();
});

test('Pre-Stepdown chosen before an import stays Pre-Stepdown, and the plan says suitable', async () => {
    const { window, document, close } = await loadTool();
    click(window, 'input[name="reviewType"][value="pre"]');
    await tick(window);
    type(window, 'importText', HAND_WRITTEN_NOTE);
    click(window, '#runImport');
    await tick(window);
    assert.equal(document.querySelector('input[name="reviewType"]:checked').value, 'pre');

    click(window, '#seg_stepdown_suitable .seg-btn[data-value="true"]');
    await tick(window);
    generateNote(window, 'physical', 'CB');
    await tick(window);
    const note = document.getElementById('summary').value;
    const plan = note.slice(note.indexOf('PLAN:'));
    assert.match(plan, /^- Suitable for ward stepdown from a nursing standpoint\.$/m);
    assert.match(note.slice(0, note.indexOf('PLAN:')), /^Suitable for ward stepdown from a nursing standpoint\.$/m,
        'still under the category as well');
    close();
});

// Real notes from November 2026, shortened and de-identified. Each had passed through DMR,
// which takes out the blank lines the tool leaves between sections, and each had been edited
// by hand on the way.
const NO_BLANK_LINES_NOTE = [
    'ALERT CNS post ICU review - Chart review',
    'Time of review: 02:45',
    'ICU Discharge Date: 18/10/2026',
    'ALERT Nursing Review Category - CAT 1',
    'Reason for ICU Admission: ',
    'Tracheostomy + Left hemiglossectomy + Neck dissection + Free flap + Full ',
    'thickness skin graft 15/10',
    'PMH:',
    '-Hypothyroidism',
    '-Hypertension',
    'ADDS=1',
    'A: Tracheostomy - cuff inflated.',
    'B: RR 12-14, SpO2 94%, Airvo 30L/21% - for humidification.',
    'C: HR 60s, NIBP 156/80.',
    'D: Alert. GCS: E4, Vt, M6.',
    'E: Temp afebrile. On Cefazolin.',
    'Bloods: Checked, nil significant',
    'LINES, DRAINS, DEVICES & WOUNDS:',
    '- IDC - inserted 15/10/26',
    '- Nil drains',
    '- Wound - Staple line around neck, nil concerns identified',
    '- Drain - Left neck, plan: remove tomorrow',
    '- Tracheostomy',
    'PATIENT FACTORS:',
    '- Mobility: SOEOB with assistance',
    '- Lives alone',
    '- ALERT Nursing Review Category - CAT 2',
    '- Bowels: BO multiple times today',
    '- Anticoagulation: Heparin 5000u TDS',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

test('with its blank lines gone, the reason stops at PMH and every section lands in its own place', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, NO_BLANK_LINES_NOTE);
    const v = id => document.getElementById(id).value;
    const prev = id => document.getElementById(id).textContent;
    // The reason used to run on through PMH, A-E, bloods and every device, to PATIENT FACTORS.
    // The line DMR wrapped is put back together.
    assert.equal(v('ptAdmissionReason'),
        'Tracheostomy + Left hemiglossectomy + Neck dissection + Free flap + Full thickness skin graft 15/10');
    // PMH needed an A-E, PICS or GOC heading after it, and this note has none.
    assert.equal(v('pmh_note'), 'Hypothyroidism\nHypertension');
    assert.match(prev('prev_adds'), /Prev: 1\)/, '"ADDS=1" is a score');
    // Read off the B line: "Trache" used to come from the tracheostomy in the reason.
    assert.match(prev('prev_o2_dev'), /Prev: Airvo\)/);
    // "Date: 18/10" was a temperature of 18, and "with ..." from the PMH was the D line.
    assert.match(prev('prev_temp'), /Prev: afebrile\)/);
    assert.match(prev('prev_alert'), /Prev: Alert\. GCS/);
    close();
});

test('a device line that says "nil", "identified" or "plan:" is still a device, and so is the rest', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, NO_BLANK_LINES_NOTE);
    const types = [...document.querySelectorAll('.device-entry')].map(e => e.dataset.type);
    assert.deepEqual(types, ['IDC', 'Wound', 'Drain', 'Other Device']);
    close();
});

test('the category, bowels and anticoagulation are not carried as patient factors', async () => {
    // One nurse moved the category line to just above PLAN, as a bullet, and the next note
    // carried it as a factor. Bowels and anticoagulation have fields of their own and print
    // under A-E; carried as text, yesterday's "BO multiple times today" went into today's note.
    const { window, document, close } = await loadTool();
    await importNote(window, document, NO_BLANK_LINES_NOTE);
    // Mobility is on the list by design - it is kept off the note a second time elsewhere.
    assert.deepEqual(factorRows(document), ['Mobility: SOEOB with assistance', 'Lives alone']);
    assert.match(document.getElementById('prev_bowels').textContent, /BO multiple times today/,
        'still offered as the previous answer');
    assert.match(document.getElementById('prev_anticoag').textContent, /Heparin 5000u TDS/);
    close();
});

// A note the tool wrote, with the time and the score retyped in DMR. Neither changes what is
// imported, and both used to raise the non-standard warning.
const RETYPED_TOOL_NOTE = [
    'ALERT CNS post ICU review - Physical review',
    'Location: 4C, Room: 454',
    'Age: 79, Weight: 89kg',
    'Time of review: 2115',
    'Stepdown Date: Today (20/10/2026)',
    'Reason for ICU Admission: CABG x 3 + Ascending aortic replacement + right axillary ',
    'cannulation',
    'HOPX: ',
    'BIBA for worsening abdominal pain.',
    'ALERT Nursing Review Category - CAT 2',
    'Allergies: ',
    '(1) Adhesive: Rash',
    '(2) Lactose: Abdominal Pain, Diarrhoea',
    'GOC: Nil Documented',
    'A-E ASSESSMENT:',
    'ADDS 5 for oxygen use, increased heart rate and increased temperature',
    'A: Patent',
    'B: RR 15-20, SpO2 >94%, NP 2L, WOB: Normal',
    'E: 38.1 @ 2000 - Blood cultures sent',
    'Bloods (taken 20/10/2026): Lac 1.1, Hb 90, APTT 29.8',
    'LINES, DRAINS, DEVICES & WOUNDS:',
    '- CVC - R) IJ',
    'PATIENT FACTORS:',
    '- Mobility: 2x assist',
    'IDENTIFIED ICU READMISSION RISK FACTORS:',
    '- Respiratory concern - Oxygen requirement - 2LNP',
    'PLAN:',
    '- ALERT nursing post ICU reviews continue.'
].join('\n');

test('a tool note with the time and the score retyped raises no warning', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, RETYPED_TOOL_NOTE);
    assert.ok(!/Non-standard/.test(document.getElementById('noticeRegion').textContent));
    close();
});

test('multi-line boxes come back whole, and a Pre-Stepdown date is not taken as the stepdown', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, RETYPED_TOOL_NOTE);
    const v = id => document.getElementById(id).value;
    const prev = id => document.getElementById(id).textContent;
    // The HPC typed into the reason box travels with it; the wrapped line is rejoined.
    assert.equal(v('ptAdmissionReason'),
        'CABG x 3 + Ascending aortic replacement + right axillary cannulation\nHOPX:\nBIBA for worsening abdominal pain.');
    // Only the first allergy used to come back.
    assert.equal(v('allergies_note'), '(1) Adhesive: Rash\n(2) Lactose: Abdominal Pain, Diarrhoea');
    assert.equal(v('goc_note'), 'Nil Documented');
    // The day of the review in ICU, not the day the patient left. Read as the stepdown, it
    // overstated time on the ward and could bring Quick Review in before 24 hours.
    assert.equal(v('stepdownDate'), '');
    assert.match(prev('prev_adds'), /Prev: 5\)/);
    // "RA" used to be found in "heart rate".
    assert.match(prev('prev_o2_dev'), /Prev: NP 2L\)/);
    assert.match(prev('prev_temp'), /Prev: 38\.1\)/);
    assert.match(prev('prev_bl_aptt'), /Prev: 29\.8\)/);
    close();
});

test('a note pasted with a blank line after every line imports as if single-spaced', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, RETYPED_TOOL_NOTE.split('\n').join(' \n \n'));
    const v = id => document.getElementById(id).value;
    assert.equal(v('ptAdmissionReason'),
        'CABG x 3 + Ascending aortic replacement + right axillary cannulation\nHOPX:\nBIBA for worsening abdominal pain.');
    assert.equal(v('allergies_note'), '(1) Adhesive: Rash\n(2) Lactose: Abdominal Pain, Diarrhoea');
    assert.ok(!/Non-standard/.test(document.getElementById('noticeRegion').textContent));
    close();
});

// Quick Review is for a patient who has been on the ward more than 24 hours. The import had a
// route of its own to the offer, which needed only a stepdown in the past and a flagged risk,
// so a CAT 2 note imported six hours after stepdown offered it. After 24 hours it is offered
// to every patient on the ward, CAT 1 included - Casey's rule, November 2026.
const followUpNote = (hoursAgo, category = 'CAT 2') => {
    const at = new Date(Date.now() - hoursAgo * 3600000);
    const pad = n => String(n).padStart(2, '0');
    return [
        'ALERT CNS post ICU review - Physical review',
        `ICU Discharge Date: ${pad(at.getDate())}/${pad(at.getMonth() + 1)}/${at.getFullYear()}`,
        `Stepdown Time: ${pad(at.getHours())}:${pad(at.getMinutes())}`,
        `ALERT Nursing Review Category - ${category}`,
        'A-E ASSESSMENT:',
        'ADDS: 2',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Respiratory concern - Oxygen requirement - 2LNP',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
};

test('importing a note never offers Quick Review before 24 hours on the ward', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, followUpNote(6));
    await tick(window, 1200);
    assert.notEqual(document.getElementById('quickReviewPrompt').style.display, 'flex', 'not at 6 hours');
    close();

    const later = await loadTool();
    await importNote(later.window, later.document, followUpNote(30));
    await tick(later.window, 1200);
    assert.equal(later.document.getElementById('quickReviewPrompt').style.display, 'flex', 'offered at 30 hours');
    later.close();

    const cat1 = await loadTool();
    await importNote(cat1.window, cat1.document, followUpNote(30, 'CAT 1'));
    await tick(cat1.window, 1200);
    assert.equal(cat1.document.getElementById('quickReviewPrompt').style.display, 'flex', 'CAT 1 too, after 24 hours');
    cat1.close();
});

// --- Last night's numbers, and the readmitted patient ----------------------------------------

test('an observation from the last note is shown for reference and carries nowhere', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith({ risks: ['- Tachycardia HR 118 (AF)', '- Awaiting dietitian review'] }));

    const strip = document.getElementById('prev_obs_strip');
    assert.ok(!strip.hidden, 'it is shown beside the risks');
    assert.match(strip.textContent, /Last note.*Tachycardia HR 118 \(AF\)/, 'as it was written, labelled as the last note');
    assert.ok(!/Tachycardia/.test(document.getElementById('scraped_issues_list').textContent),
        'it is not on the risk list');
    assert.match(document.getElementById('scraped_issues_list').textContent, /Awaiting dietitian review/,
        'other lines still carry as before');
    assert.equal(document.getElementById('catText').textContent, 'CAT 3', 'it does not reach the category');

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.ok(!/Tachycardia/.test(note), "and it does not reach tonight's note");
    close();
});

test("tonight's observation is the only one the note states", async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith({ risks: ['- Tachycardia HR 118'] }));
    type(window, 'c_hr', '115');
    await tick(window);

    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.match(note, /Tachycardia HR 115/, "tonight's reading is the finding");
    assert.ok(!/HR 118/.test(note), "last night's is not");
    close();
});

test('a second import replaces the last note\'s observations', async () => {
    const { window, document, close } = await loadTool();
    await importNote(window, document, noteWith({ risks: ['- Hypotension SBP 85'] }));
    assert.match(document.getElementById('prev_obs_strip').textContent, /SBP 85/);
    await importNote(window, document, noteWith());
    click(window, '#confirmImportOverwrite');
    await tick(window, 900);
    const strip = document.getElementById('prev_obs_strip');
    assert.ok(strip.hidden && !/SBP 85/.test(strip.textContent), 'nothing from the first note is left behind');
    close();
});

const fillIdentifiers = (window, document) => {
    type(window, 'ptName', 'ABC');
    type(window, 'ptMrn', '123');
    type(window, 'reviewerInitials', 'XY');
    document.getElementById('ptWard').value = '6B';
    document.getElementById('ptWard').dispatchEvent(new window.Event('change', { bubbles: true }));
};

test('a patient back from a second ICU admission is asked about, not upgraded', async () => {
    const { window, document, close } = await loadTool();
    fillIdentifiers(window, document);
    type(window, 'ptAdmissionReason', 'Pericardial tamponade - readmitted to ICU after type A dissection repair');
    await tick(window);

    const region = document.getElementById('noticeRegion');
    assert.match(region.textContent, /Possible ICU readmission/, 'the question is asked');
    assert.equal(document.getElementById('catText').textContent, 'CAT 3', 'and nothing has been changed for them');

    click(window, '[data-notice-action="readmit-cat1"]');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 1', 'one click raises it');
    assert.ok(!/Possible ICU readmission/.test(region.textContent), 'and the question is answered');

    generateNote(window);
    await tick(window);
    assert.match(document.getElementById('summary').value, /ICU readmission this admission/,
        'the note says why the category is higher');
    close();
});

test('keeping the category answers the question for that patient', async () => {
    const { window, document, close } = await loadTool();
    fillIdentifiers(window, document);
    type(window, 'icuSummary', 'Bounced back to ICU overnight with fast AF');
    await tick(window);
    click(window, '[data-notice-action="readmit-keep"]');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 3');
    type(window, 'quickNotes', 'reviewed again');
    await tick(window);
    assert.ok(!/Possible ICU readmission/.test(document.getElementById('noticeRegion').textContent),
        'it is not asked a second time');
    close();
});

test("the tool's own readmission heading, and a plain negative, ask nothing", async () => {
    const { window, document, close } = await loadTool();
    fillIdentifiers(window, document);
    await importNote(window, document, noteWith());
    type(window, 'quickNotes', 'No readmission to ICU required overnight');
    await tick(window);
    assert.ok(!/Possible ICU readmission/.test(document.getElementById('noticeRegion').textContent),
        '"IDENTIFIED ICU READMISSION RISK FACTORS" and "no readmission" are not readmissions');
    close();
});

test('swallow sits beside respiratory and prints only what was pressed', async () => {
    const { window, document, close } = await loadTool();
    assert.equal(document.getElementById('resp_wrapper').nextElementSibling.id, 'swallow_wrapper');

    const drawer = document.getElementById('swallow_gate_content');
    assert.equal(drawer.style.display, 'none');

    // Left blank, the note says nothing about swallow at all.
    generateNote(window);
    await tick(window);
    assert.ok(!/Swallow/.test(document.getElementById('summary').value));

    click(window, '#seg_swallow .seg-btn[data-value="concerns"]');
    assert.equal(drawer.style.display, 'block');
    click(window, '#toggle_swallow_sp');
    click(window, '#toggle_swallow_upright');
    await tick(window);
    assert.equal(document.getElementById('catText').textContent, 'CAT 2');
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    // A concern is a risk: its actions travel on the risk line, and nothing goes under A-E.
    assert.match(note, /- Swallow concern - aspiration risk \(SP referred, upright for intake\)\n/);
    assert.equal((note.match(/Swallow/g) || []).length, 1, note);
    const ae = note.split('A-E ASSESSMENT:')[1]?.split('\n\n')[0] || '';
    assert.ok(!/Swallow/.test(ae), ae);

    // There is no Cleared: a cleared swallow is the default and needs nothing in the note.
    assert.equal(document.querySelector('#seg_swallow .seg-btn[data-value="cleared"]'), null);
    assert.deepEqual([...document.querySelectorAll('#seg_swallow .seg-btn')].map(b => b.dataset.value),
        ['not_assessed', 'concerns']);
    close();
});

test('a swallow concern comes back on its own box, carried forward like the other gates', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'A-E ASSESSMENT:',
        'B: RR 18, SpO2 95%, 2L NP',
        '',
        'IDENTIFIED ICU READMISSION RISK FACTORS:',
        '- Swallow concern - aspiration risk (SP referred, NBM)',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);

    const box = document.getElementById('swallow_wrapper');
    assert.ok(box.classList.contains('carried-forward'));
    assert.ok(document.querySelector('#seg_swallow .seg-btn[data-value="concerns"]').classList.contains('active'));
    // The actions were the last reviewer's, not this one's: none are pressed on import.
    assert.equal(document.getElementById('toggle_swallow_sp').dataset.value, 'false');
    // On the box, not also staged as loose text - the risk is stated once in the note.
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    assert.equal((note.match(/Swallow concern/g) || []).length, 1, note);
    close();
});

test('"not yet assessed" never prints; actions pressed under it still do', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#seg_swallow .seg-btn[data-value="not_assessed"]');
    await tick(window);
    generateNote(window);
    await tick(window);
    assert.ok(!/Swallow|not yet assessed/i.test(document.getElementById('summary').value));

    // SP referral is offered only under Concerns.
    assert.equal(document.getElementById('toggle_swallow_sp').style.display, 'none');
    click(window, '#toggle_swallow_nbm');
    click(window, '#toggle_swallow_upright');
    await tick(window);
    generateNote(window);
    await tick(window);
    const note = document.getElementById('summary').value;
    // Not a risk, so it sits with the patient factors and scores nothing.
    const factors = note.split('PATIENT FACTORS:')[1] || '';
    assert.match(factors, /- Swallow: NBM, upright for intake\n/);
    assert.equal((note.match(/Swallow/g) || []).length, 1, note);
    assert.ok(!/not yet assessed/i.test(note));
    assert.equal(document.getElementById('catText').textContent, 'CAT 3');

    // Pressed under Concerns, then moved back to Not yet assessed: the referral goes with it.
    click(window, '#seg_swallow .seg-btn[data-value="concerns"]');
    assert.equal(document.getElementById('toggle_swallow_sp').style.display, '');
    click(window, '#toggle_swallow_sp');
    click(window, '#seg_swallow .seg-btn[data-value="not_assessed"]');
    assert.equal(document.getElementById('toggle_swallow_sp').dataset.value, 'false');
    close();
});

test('a not-yet-assessed swallow in the last note is not carried as text', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#btnOpenImport');
    document.getElementById('importText').value = [
        'ALERT CNS post ICU review - Physical review',
        'Patient: ABC | URN: ...123',
        'ICU Discharge Date: 18/08/2026',
        '',
        'PATIENT FACTORS:',
        '- Mobility: Independent',
        '- Swallow: NBM, upright for intake',
        '',
        'PLAN:',
        '- ALERT nursing post ICU reviews continue.'
    ].join('\n');
    click(window, '#runImport');
    await tick(window, 900);
    generateNote(window);
    await tick(window);
    assert.ok(!/Swallow/.test(document.getElementById('summary').value), document.getElementById('summary').value);
    assert.ok(!document.querySelector('#seg_swallow .seg-btn.active'));
    close();
});

test('HF trache connector scores and prints like HFNP, on top of the tracheostomy', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#oxMod .select-btn[data-value="Trache"]');
    click(window, '#tracheType .select-btn[data-value="Tracheostomy"]');
    click(window, '#tracheStatus .select-btn[data-value="Stable"]');
    // The interface row is there, its fields are not until one is chosen.
    assert.equal(document.querySelector('.trachHfOnly').style.display, 'none');
    click(window, '#tracheInterface .select-btn[data-value="HF"]');
    assert.equal(document.querySelector('.trachHfOnly').style.display, 'block');
    type(window, 'trachHfFio2', '40');
    type(window, 'trachHfFlow', '50');
    await tick(window);
    assert.equal(document.getElementById('b_device').value, 'HF trache 40%/50L');
    assert.equal(document.getElementById('catText').textContent, 'CAT 1');
    generateNote(window);
    await tick(window);
    let note = document.getElementById('summary').value;
    assert.match(note, /^B: .*HF trache 40%\/50L/m);
    assert.match(note, /HF trache - FiO2 40%/);
    assert.match(note, /Tracheostomy patient/);

    type(window, 'trachHfFio2', '60');
    await tick(window);
    generateNote(window);
    await tick(window);
    assert.match(document.getElementById('summary').value, /HF trache - high FiO2 60%/);

    // Inside a respiratory concern it joins that line, as HFNP does.
    click(window, '#seg_resp_concern .seg-btn[data-value="true"]');
    await tick(window);
    generateNote(window);
    await tick(window);
    note = document.getElementById('summary').value;
    assert.match(note, /Respiratory concern - HF trache - high FiO2 60%/);
    close();
});

test('Swedish nose and Other print on the B line and score only the tracheostomy', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#oxMod .select-btn[data-value="Trache"]');
    click(window, '#tracheType .select-btn[data-value="Laryngectomy"]');
    click(window, '#tracheStatus .select-btn[data-value="Stable"]');
    // Offered for a laryngectomy too.
    click(window, '#tracheInterface .select-btn[data-value="HME"]');
    await tick(window);
    assert.equal(document.getElementById('b_device').value, 'Swedish nose');
    assert.equal(document.getElementById('catText').textContent, 'CAT 2');
    generateNote(window);
    await tick(window);
    let note = document.getElementById('summary').value;
    assert.match(note, /^B: .*Swedish nose/m);
    assert.ok(!/FiO2/.test(note), note);

    click(window, '#tracheInterface .select-btn[data-value="Other"]');
    assert.equal(document.querySelector('.trachOtherOnly').style.display, 'block');
    assert.equal(document.querySelector('.trachHfOnly').style.display, 'none');
    type(window, 'trachOther_note', 'Stoma mask 6L 28%');
    await tick(window);
    assert.equal(document.getElementById('b_device').value, 'Stoma mask 6L 28%');
    assert.equal(document.getElementById('catText').textContent, 'CAT 2');
    close();
});

test('typing an HF trache into the device box stays on the trache, not HFNP', async () => {
    const { window, document, close } = await loadTool();
    type(window, 'b_device', 'HF trache 40%/50L');
    await tick(window);
    assert.ok(document.querySelector('#oxMod .select-btn[data-value="Trache"]').classList.contains('active'));
    assert.ok(document.querySelector('#tracheInterface .select-btn[data-value="HF"]').classList.contains('active'));
    assert.equal(document.getElementById('trachHfFio2').value, '40');
    assert.equal(document.getElementById('trachHfFlow').value, '50');
    assert.equal(document.getElementById('b_device').value, 'HF trache 40%/50L');

    type(window, 'b_device', 'Swedish nose');
    await tick(window);
    assert.ok(document.querySelector('#tracheInterface .select-btn[data-value="HME"]').classList.contains('active'));
    close();
});

test('High Flow on the ADDS calculator keeps a trache patient on the trache', async () => {
    const { window, document, close } = await loadTool();
    click(window, '#oxMod .select-btn[data-value="Trache"]');
    await tick(window);
    click(window, '.o2-chip[data-val="40%"]');
    await tick(window);
    assert.ok(document.querySelector('#oxMod .select-btn[data-value="Trache"]').classList.contains('active'));
    assert.ok(document.querySelector('#tracheInterface .select-btn[data-value="HF"]').classList.contains('active'));
    assert.equal(document.getElementById('trachHfFio2').value, '40');
    close();
});
