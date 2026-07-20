/**
 * Closed-Won → Project automation (WES/Bob's, M.3 + T4.3 upgrade).
 *
 * When an Opportunity flips to StageName = 'Closed Won' AND its Type is
 * one of the New-Construction categories, spawn a PMT_Project__c under
 * a PMT_Program__c for the Account. Idempotent — short-circuits if a
 * Project already exists for the Opp.
 *
 * Type routing (the Closed Won fanout):
 *   New Construction - Production  → closed-won-project (this file)
 *   New Construction - Custom      → closed-won-project (this file)
 *   Retail / Commercial / Solar / Solutions
 *                                  → opp-closed-won-wo (sibling automation)
 *
 * Find-or-create Program (§2.2 — per-builder)
 * --------------------------------------
 * Builder Custom and edge-case Production opps where Account.Program__c is
 * blank used to silently no-op. The current rule:
 *
 *   1. If Account.Program__c is populated → use it.
 *   2. Else look up any existing PMT_Program__c for this Account (matched by
 *      Account__c FK). If found → use it AND backfill Account.Program__c.
 *   3. Else create a new PMT_Program__c keyed off the Account, then backfill
 *      Account.Program__c so subsequent opps short-circuit at step 1.
 *
 * Key = the Builder Account itself. ONE Program per builder, reused forever
 * (§2.2 decision, 2026-06-09). The prior implementation keyed per-Account+Year
 * to disambiguate annual program cycles; Bobby's canonical model is one
 * standing Program per builder, so the Year was dropped. Project↔Opportunity
 * stays 1:1 (idempotent on Project.Opportunity__c below).
 */

const NC_TYPES = new Set([
  'New Construction - Production',
  'New Construction - Custom',
]);

/**
 * Resolves the Program to spawn this Project under. Returns the Program Id.
 * Mutates Account.Program__c if it was blank.
 */
function resolveOrCreateProgram({ org, account, opp }) {
  // Step 1 — Account already points at a Program.
  if (account.Program__c) {
    console.info(
      `[ClosedWon_SpawnProject] Account ${account.Id} → existing Program__c ${account.Program__c}.`
    );
    return account.Program__c;
  }

  const programLabel = `${account.Name} — New Construction Program`;

  // Step 2 — find an existing per-builder Program for this Account.
  // §2.2: ONE Program per builder (no Year). If multiple exist from legacy
  // per-year creation, reuse the earliest (most-stable) one.
  const matches = (org.query('PMT_Program__c', {
    where: p => p.Account__c === account.Id,
  }) || []);
  const existing = matches.sort((a, b) =>
    String(a.CreatedDate || a.Id).localeCompare(String(b.CreatedDate || b.Id))
  )[0];

  if (existing) {
    console.info(
      `[ClosedWon_SpawnProject] Account ${account.Id} → reusing per-builder Program ${existing.Id} ('${existing.Name}').`
    );
    // Backfill so the next opp short-circuits at step 1.
    try { org.update('Account', account.Id, { Program__c: existing.Id }); }
    catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Could not backfill Account.Program__c for ${account.Id}:`, e);
    }
    return existing.Id;
  }

  // Step 3 — create.
  console.info(
    `[ClosedWon_SpawnProject] Account ${account.Id} → creating new Program '${programLabel}'.`
  );
  const created = org.create('PMT_Program__c', {
    Name: programLabel,
    Account__c: account.Id,
    OwnerId: opp.OwnerId || account.OwnerId || null,
    Program_Health__c: 'Not Started',
    Description__c:
      `Auto-created on Closed Won of Opportunity "${opp.Name}". ` +
      `Find-or-create key: Builder Account (one Program per builder). ` +
      `Edit freely; subsequent NC opps for this Account reuse this Program.`,
  });

  try { org.update('Account', account.Id, { Program__c: created.Id }); }
  catch (e) {
    console.warn(`[ClosedWon_SpawnProject] Could not backfill Account.Program__c for ${account.Id}:`, e);
  }

  if (typeof window !== 'undefined' && typeof window.pushToast === 'function') {
    window.pushToast({
      kind: 'info',
      msg: `Program created: ${created.Name}`,
    });
  }

  return created.Id;
}

registerTrigger({
  name: 'ClosedWon_SpawnProject',
  object: 'Opportunity',
  when: 'afterUpdate',
  fields: ['StageName'],
  description: 'On Closed Won for New Construction (Production or Custom) Opportunities, find-or-creates a PMT_Program__c for the Account (per-builder key, one Program per builder) and spawns a PMT_Project__c under it. Backfills Account.Program__c and stamps Opportunity.Project__c.',
  triggers: 'Opportunity.StageName changes to "Closed Won" AND Type is "New Construction - Production" or "New Construction - Custom".',
  handler: ({ org, ev }) => {
    const before = ev.before || {};
    const opp    = ev.record || {};

    // Only fire on the transition *into* Closed Won.
    if (before.StageName === 'Closed Won') return;
    if (opp.StageName !== 'Closed Won') return;

    // FIX-C (2026-07-08): gate on the NC RECORD TYPE, not Type. Change Order clones carry
    // Type = "Change Order" but keep the NC record type (NC_Production / NC_Custom) and must
    // still spawn a Project. Retail / Commercial / Solar / Solutions (non-NC record types)
    // route to opp-closed-won-wo.jsx. Falls back to Type / Department when no RecordType is set.
    var _rt = null;
    if (opp.RecordTypeId) { try { _rt = org.get('RecordType', opp.RecordTypeId); } catch (_) { _rt = null; } }
    var _isNC = _rt ? String(_rt.DeveloperName || '').startsWith('NC_')
                    : (NC_TYPES.has(opp.Type) || opp.Department__c === 'New Construction');
    if (!_isNC) {
      console.info(`[ClosedWon_SpawnProject] Opp ${opp.Id} (Type '${opp.Type}', RT '${_rt ? _rt.DeveloperName : 'none'}') is not NC — skip.`);
      return;
    }

    if (!opp.AccountId) {
      console.info(`[ClosedWon_SpawnProject] Opp ${opp.Id} has no AccountId — skip.`);
      return;
    }

    let account;
    try { account = org.get('Account', opp.AccountId); }
    catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Account ${opp.AccountId} not found — skip.`, e);
      return;
    }

    // Idempotency: if a Project already traces back to this Opp, do nothing.
    const existing = org.query('PMT_Project__c', {
      where: { Opportunity__c: opp.Id },
      limit: 1,
    });
    if (existing.length) {
      console.info(`[ClosedWon_SpawnProject] Project ${existing[0].Id} already exists for Opp ${opp.Id} — skip.`);
      return;
    }

    // Resolve (or create) the Program for this Account.
    const programId = resolveOrCreateProgram({ org, account, opp });
    if (!programId) {
      console.warn(`[ClosedWon_SpawnProject] Could not resolve a Program for Opp ${opp.Id} — skip.`);
      return;
    }

    // Re-read the Account in case Program__c was just backfilled.
    let refreshedAccount;
    try { refreshedAccount = org.get('Account', opp.AccountId); }
    catch (_) { refreshedAccount = account; }

    // Derive LOE from deal size — demo heuristic, would live in a setting
    // object in a live org.
    const amount = Number(opp.Amount) || 0;
    let loe = 'Medium';
    if (amount < 50_000)        loe = 'Small';
    else if (amount <= 200_000) loe = 'Medium';
    else                        loe = 'Large';

    // Dates keyed off CloseDate. CloseDate is stored as YYYY-MM-DD in this
    // POC; _addDaysISO keeps the string format. If CloseDate is missing, fall
    // back to today so the Project still has a coherent schedule.
    const baseDate = opp.CloseDate || new Date().toISOString().slice(0, 10);
    const _addDaysISO = (iso, d) => {
      const t = new Date(iso + 'T00:00:00Z');
      t.setUTCDate(t.getUTCDate() + d);
      return t.toISOString().slice(0, 10);
    };

    const projectName = `${refreshedAccount.Name} — ${opp.Name}`;

    const todayISO = new Date().toISOString().slice(0, 10);

    // NC LLC layer — builders spin up a single-member LLC per subdivision/plat
    // to limit liability. Create that LLC account here, parent it to the
    // builder, and make it the Project's Account so every child (lot) account
    // created during Create Work Orders rolls up to the LLC (not the builder).
    // Name: "<Builder> - <Subdivision>, LLC", or "<Builder> - <Year>, LLC" when
    // the Opportunity has no Plat/Subdivision.
    const subdivision = (opp.Plat__c || '').trim();
    const llcYear = String(baseDate || todayISO).slice(0, 4);
    const llcName = subdivision
      ? `${refreshedAccount.Name} - ${subdivision}, LLC`
      : `${refreshedAccount.Name} - ${llcYear}, LLC`;
    let projectAccountId = refreshedAccount.Id; // fallback to builder if LLC create fails
    try {
      const llc = org.create('Account', {
        Name: llcName,
        Type: 'LLC',
        ParentId: refreshedAccount.Id,
        // Stamp the per-builder Program on the LLC too, so the Account→Projects
        // "via Program" related list resolves on the LLC as well as the builder.
        Program__c: programId,
        Subdivision__c: subdivision || null,
        Jurisdiction__c: refreshedAccount.Jurisdiction__c || null,
      });
      if (llc && llc.Id) projectAccountId = llc.Id;
    } catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Could not create LLC account for Opp ${opp.Id} — using the builder as the Project account.`, e);
    }

    // R2-18: new NC projects default to Shauna Beck (NC project intake lead, alias
    // "sbeck"), who then reassigns to her team. Resolved by alias so the exact User
    // Id can differ per branch; falls back to the Opportunity owner if not found.
    let projectOwnerId = opp.OwnerId;
    try {
      const _intake = (org.query('User', { where: u => u.Alias === 'ssmith' }) || [])[0];
      if (_intake) projectOwnerId = _intake.Id;
    } catch (_) {}

    const created = org.create('PMT_Project__c', {
      Name: projectName,
      Program__c: programId,
      Account__c: projectAccountId,
      // R2-18: Project owner defaults to Shauna (NC intake lead); she reassigns to her team.
      OwnerId: projectOwnerId,
      Project_Status__c: 'Initiate',
      Project_Health__c: 'Not Started',
      // Pass 3 — PMT Console fields: the project starts executing the day the
      // deal closes. Start Date = today (Current Stage stamped just below).
      Start_Date__c: todayISO,
      Level_of_Effort__c: loe,
      Initial_Start_Date__c: _addDaysISO(baseDate, 7),
      Initial_End_Date__c:   _addDaysISO(baseDate, 90),
      Go_Live_Date__c:       _addDaysISO(baseDate, 120),
      Release_Date__c:       _addDaysISO(baseDate, 120),
      // Description is copied verbatim from the Opportunity (no template text).
      // If the Opp has no description, the Project's stays blank.
      Description__c: opp.Description || null,
      // Department + Primary Contact inherit from the source Opportunity.
      // Department feeds Owners_Department__c (label "Department"); Contact feeds
      // Contact__c, which is pushed down onto each Work Order at WO-create time.
      Owners_Department__c: opp.Department__c || null,
      // #44 — Project primary Contact = the Opportunity's Builder Contact
      // (Superintendent), falling back to the standard Contact. NC opps carry
      // the superintendent in Builder_Contact__c, not the standard ContactId,
      // so prefer it. Pushed down onto each Work Order at WO-create time.
      Contact__c: opp.Builder_Contact__c || opp.ContactId || null,
      Opportunity__c: opp.Id,
      // Subdivision/plat carries from the Opportunity so Create Work Orders can
      // push it down to each lot Account (→ FSL cover sheet).
      Subdivision__c: subdivision || null,
      // T2-13: roll the Opportunity's Lot Count down to the Project as Total Homes
      // Contracted at project creation (Bobby 6/26). Started/Completed are derived
      // from the Project's Work Orders.
      Total_Homes_Contracted__c: Number(opp.Estimated_Lot_Count__c) || null,
    });

    // Pass 3 — Project_Current_Stage__c = 'Execute' (sensible: a Closed-Won
    // NC deal goes straight into execution). Stamped as a guarded follow-up
    // update so a picklist-value mismatch can never abort the create above.
    try {
      org.update('PMT_Project__c', created.Id, { Project_Current_Stage__c: 'Execute' });
    } catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Could not stamp Project_Current_Stage__c on ${created.Id}:`, e);
    }

    // Stamp the forward pointer on the Opportunity so Project__c renders in
    // highlights + details immediately after the Closed Won transition.
    try {
      org.update('Opportunity', opp.Id, { Project__c: created.Id });
    } catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Could not stamp Opportunity.Project__c on ${opp.Id}:`, e);
    }

    // Pass 3 (Hannah: "Relate opp floor plans to new project is not
    // happening") — stamp PMT_Project__c on every Opportunity_Floor_Plan__c
    // belonging to this Opportunity so the plans roll up under the Project.
    try {
      const ofps = org.query('Opportunity_Floor_Plan__c', {
        where: { Opportunity__c: opp.Id },
      }) || [];
      for (const ofp of ofps) {
        try { org.update('Opportunity_Floor_Plan__c', ofp.Id, { PMT_Project__c: created.Id }); }
        catch (e) {
          console.warn(`[ClosedWon_SpawnProject] Could not stamp OFP ${ofp.Id}.PMT_Project__c:`, e);
        }
      }
      if (ofps.length) {
        console.info(`[ClosedWon_SpawnProject] Related ${ofps.length} Opportunity Floor Plan(s) to Project ${created.Id}.`);
      }
    } catch (e) {
      console.warn(`[ClosedWon_SpawnProject] Could not relate OFPs to Project ${created.Id}:`, e);
    }

    // Presenter-facing toast.
    if (typeof window !== 'undefined' && typeof window.pushToast === 'function') {
      window.pushToast({
        kind: 'success',
        msg: `Project created: ${created.Name}`,
      });
    } else {
      console.info(`[ClosedWon_SpawnProject] Created Project ${created.Id} (${created.Name}).`);
    }
  },
});
