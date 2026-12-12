# Since A9.4: Swallow box and trache interfaces (10-12 December 2026)

### 🥄 Swallow has its own box

* **New Swallow box in Risk Assessment**, next to Respiratory: **Not yet assessed / Concerns**. It used to be "Poor Swallow?" inside the respiratory drawer, which was only seen once a respiratory concern had been raised. Aspiration readmissions this year were in patients who looked fine from a respiratory point of view. There is no Cleared option: a cleared swallow is the default and needs nothing in the note.
* **Only Concerns scores** (amber, the same weight the old toggle had). It is written as a risk, with the actions pressed and any details in brackets, e.g. `Swallow concern - aspiration risk (SP referred, upright for intake)`.
* **Not yet assessed never scores and is never written as such**, because it can't be told apart from an oversight. Actions pressed under it go under **Patient Factors**, e.g. `Swallow: NBM, upright for intake`. If nothing is pressed, or the box is left blank, nothing about swallow goes in the note.
* **Swallow is no longer written under A-E.**
* **Optional actions** appear for Not yet assessed or Concerns: SP referred (Concerns only), NBM, modified diet/fluids, upright for intake, supervised meals, oral intake only when alert, plus a free-text details box.
* **The Risk Assessment boxes are now two wide** instead of three, so each box and its drawer has more room.
* A swallow concern in the last note comes back on the Swallow box, carried forward like the other concerns. The last reviewer's actions are not carried.

### 🫁 Trache / Lary: what's attached

* **New row under Trache / Lary: HF Trache Connector / Swedish Nose / Other.** Shown for laryngectomies too.
* **HF Trache Connector** has the same FiO2 and Flow boxes as HFNP and scores the same way (CAT 1; "high FiO2" at 60% or more), on top of the tracheostomy line. The B line reads `HF trache 40%/50L` and the risk `HF trache - FiO2 40%`.
* **Swedish Nose** prints on the B line and scores nothing beyond the tracheostomy itself.
* **Other** gives a box for what is attached (e.g. stoma mask 6L 28%), printed on the B line. No extra score.
* Typing an HF trache into the oxygen device box, or choosing High Flow on the ADDS calculator for a patient already on Trache / Lary, now stays on the trache instead of switching them to HFNP.

# ALERT Tool Changelog: A9.4 (6 December 2026)

Everything since A9.3 (28 August). Much of this reached the live tool in smaller updates between
September and November without a new version number. These notes bring it together, along with
this release's own changes.

**Everyone needs to hard-refresh once** (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) to pick this up.

### ⚠️ Read this first: changes to how the category is reached

* **A-E findings now count.** Until now, the A-E panel only went into the note. A patient written up as thready, cool and slow to refill, with a clean ADDS, came out CAT 3. These findings now raise an amber risk:
  * **A:** stridor, noisy breathing or partial obstruction.
  * **C:** thready pulses, cool or poorly perfused, or capillary refill of 4s or more.
* **Increased work of breathing** opens the respiratory concern gate. The note then reads "Respiratory concern - increased work of breathing".
* **An irregular rhythm asks whether it is new.** It only scores if you answer Yes, because most of the ward's post-cardiac patients have chronic AF.
* **Possible ICU readmission.** If the admission reason, ICU summary, notes or lists mention a readmission to ICU, the tool asks whether the patient warrants a higher category. You can raise them to CAT 1, raise a CAT 3 to CAT 2, or keep the current category. The tool cannot see how long the earlier ICU stay was, so it asks rather than scores. It asks once per patient.

### 📥 Importing the last ALERT DMR note

* **Last note's observations are shown for reference only.** Lines such as "Tachycardia HR 118" or "Hypoxia SpO2 86%" in the last note's risks now appear in a quiet **Last note** strip. They are not added to today's list, note, handover line or category. Today's obs raise their own line if the finding is still true.
* **Notes edited in DMR import properly.** Notes that have lost their blank lines, been double-spaced, or had sections moved around now read each section into its own place. Reason for admission, allergies, GOC and PMH are read in full. Blood results and devices no longer end up in Patient Factors.
* **Notes the tool did not write raise a banner** until the new note is generated, so you know to check what came across. A tool note with only the time or ADDS line retyped does not raise it.
* **Risks are said once.** A risk the last note recorded that today's assessment also reaches prints once, in today's wording. The "(carried N)" count is gone from the note and the lists.
* **Readmission Risks and Patient Factors cards** now show in a Full Review whenever the import puts something on them, so carried lines can be checked, edited or deleted. They stay hidden when empty.
* **Quick Review is only offered after more than 24 hours on the ward**, including when it is offered after an import.

### 🫁 A-E and the ADDS calculator (new in this release)

* **1.5LNP chip** for the oxygen device, in A-E and in the calculator. 1.5L is now read as 1.5L, not rounded down to 1L.
* **Nasal prongs are written as `2LNP`**, not `NP 2L`, when the tool fills in the oxygen device.
* **Airway row in the ADDS calculator.** It starts on `Patent`, which goes on the note's A line once you enter obs in the calculator, so the usual answer needs no click. It will not replace an airway already recorded, such as a tracheostomy. `Other` opens a box for anything else, e.g. "trache 8.0 portex". Airway is not part of ADDS and does not change the score.

### 🩸 Bloods

* **One electrolyte prompt.** Low K, Mg and PO4 share one check: "K+ 3.3, Mg 0.75, PO4 0.4 - replace if not already given, then repeat level".
* **The Mg check now starts below 0.8**, not 1.0. Under 0.7 still flags amber.
* **Units shown beside every range** on the bloods grid.
* **Empty bloods.** When no results are entered, the DMR dialog asks once per patient: Enter bloods, Nil significant, Improving, Not checked, or Not required. **Not required** leaves bloods out of the note and handover line.

### 📝 The note and the handover line

* **Stepdown suitability is "from a nursing standpoint"** wherever the note states it.
* **Anticoagulation and VTE are one box** ("Anticoagulation / VTE"), with Infusions beside it. Older notes with either heading import into it.
* **The handover line leaves out "ADDS --"** when there is no score. A real 0 still prints. Bloods already quoted in a risk are not repeated, and Pre-Stepdown reads "PRE-STEPDOWN (IN ICU)".
* **Times are always 24-hour.** Around midnight the review time box could come up blank and the handover line could print "12:05 AM". This is fixed.
* **The DMR dialog** has one row per question, shows only the questions still open, and has a **Continue** button. Pre-Stepdown reviews are always physical and never ask the method.

### 👤 Reviewer and Pre-Stepdown

* **ICU reviewers.** Pre-Stepdown reviews can be recorded as done by ICU (CNS or CNC) as well as ALERT (CNS or CN). The REDCap shortcut is hidden while ICU is selected, because REDCap has no matching code. When an ICU reviewer chooses medical rounding, the tool says to ring the ALERT CN on 29461, and the note says the referral is outstanding.
* **Pre-Stepdown no longer asks about discharge.** The Quick Review prompt states how long the category keeps the patient on the list after stepdown (24h, 48h or 72h). The Pre-Stepdown medical rounding toggle now reaches the plan and the note. Previously it did not.

### 🔧 Smaller fixes

* In Quick Review, the bloods and ADDS cards say what they hold, e.g. "6 results entered". Nothing is saved anywhere; the chip only describes the form.
* Clear Data puts the MODS boxes away for the next patient. Switching MODS off clears the MODS number instead of reporting it as ADDS.
* The follow-up plan heading is now "Proposed follow-up", and the new-risk notice is shorter.
* An empty dashed box under Readmission Risks is gone, and the ALERT logo's "!" is red again.
