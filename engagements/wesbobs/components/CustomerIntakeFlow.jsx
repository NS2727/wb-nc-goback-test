/**
 * Customer Intake screen flow (T8.B — rewrite per Bobby's round-2 feedback).
 *
 * 5-step modal launched from the CSR home banner ("+ Customer Intake").
 *
 * Steps:
 *   1. Brand — WES or Bob's. POC stand-in for Dial Pad number / email-domain
 *      based routing in production.
 *   2. Identify Customer — explicit toggle: Search existing OR Add new Account.
 *      Search path: type query → pick from results.
 *      New-account path: inline form creates ONLY the Account (no Contact yet).
 *      Contact follows in step 3.
 *   3. Contact — Account is now selected. Form auto-fills Contact.MailingAddress
 *      from Account.ShippingAddress. CSR can override or leave blank for
 *      contact-less Cases (rare but supported).
 *   4. Reason for Contact — radio: Service or Purchase. No help text per Bobby.
 *   5. Details — Case branch (Subject/Reason/Priority/Origin/Asset; pulls
 *      Contact Name/Phone/Email through to the Case standard fields) OR
 *      Opportunity branch (Name/Type/Stage/Amount/CloseDate/Complexity/Bid
 *      Hours/Description).
 *
 * NC opps are not created here — they go through the "New NC Opportunity"
 * button on Builder accounts.
 */

function CustomerIntakeFlow({onClose, onCreated}){
  useOrg();
  const meta = SCHEMA().Opportunity;
  // Customer Intake never creates NC opportunities — those flow through
  // the "New NC Opportunity" button on Builder Accounts. Filter the RT
  // list down to the retail-shaped paths.
  const recordTypes = (meta.recordTypes || [])
    .filter(rt => !rt.apiName.startsWith('NC_'));

  const [step, setStep] = React.useState(1);
  const [brand, setBrand] = React.useState('WES');

  // Step 2 — Customer
  const [customerMode, setCustomerMode] = React.useState('search'); // 'search' | 'new'
  const [search, setSearch] = React.useState('');
  const [selectedAccountId, setSelectedAccountId] = React.useState(null);
  const [newAccount, setNewAccount] = React.useState({
    Name: '',                                   // optional company name (Builder/Property Manager); blank for residential
    Phone: '',
    // T8.I.A — Account.Type picklist remapped to:
    //   Residential / Commercial / Builder / Property Manager / Realtor / Other.
    // Customer Intake spawns end-customer accounts → Residential is the
    // correct default for a typical inbound retail customer.
    Type: 'Residential',
    BillingStreet: '', BillingCity: '', BillingState: 'WA', BillingPostalCode: '',
  });
  const [accountCreatedThisFlow, setAccountCreatedThisFlow] = React.useState(false);

  // Step 3 — Contact
  const [contactMode, setContactMode] = React.useState('search'); // T8.I.C — 'search' | 'new'
  const [contactSearch, setContactSearch] = React.useState('');
  const [contactDropdownOpen, setContactDropdownOpen] = React.useState(false);
  const [selectedContactId, setSelectedContactId] = React.useState(null);
  const [newContact, setNewContact] = React.useState({
    FirstName: '', LastName: '', Phone: '', MobilePhone: '', Email: '',
    MailingStreet: '', MailingCity: '', MailingState: 'WA', MailingPostalCode: '',
  });
  const [contactCreatedThisFlow, setContactCreatedThisFlow] = React.useState(false);

  // Step 4 — Reason for contact
  const [reason, setReason] = React.useState(null);  // 'Service' | 'Purchase'

  // Step 5 — branch details
  const [serviceDetails, setServiceDetails] = React.useState({
    Subject: '',
    Description: '',
    Priority: 'Medium',
    Origin: 'Phone',
    Reason: 'Repair',
    AssetId: '',
  });

  const [salesDetails, setSalesDetails] = React.useState({
    Name: '',
    // T8.I.G — Customer Intake only spawns Retail opportunities.
    Type: 'Retail',
    StageName: 'New',
    Amount: '',
    CloseDate: futureDateIso(30),
    Description: '',
    // T8.K.B — Inquiry Type captures what the customer originally called
    // about (distinct from final sold scope). Drives close-rate-by-inquiry
    // reporting + feeds Opportunity auto-name.
    Inquiry_Type__c: 'Other',
    // T8.K.C — Department owns the Opp (HVAC/Plumbing/Electrical/etc.).
    // Defaults to HVAC; rep can pivot at intake.
    Department__c: 'HVAC',
  });

  // Resolve the Account currently in scope (existing search pick or just-created)
  const selectedAccount = selectedAccountId ? ORG().get('Account', selectedAccountId) : null;

  // Auto-prefill contact mailing address from Account.ShippingAddress whenever
  // we pivot to step 3 with a fresh Account selected and the Contact form is
  // still empty.
  React.useEffect(() => {
    if (step !== 3 || !selectedAccount || selectedContactId || newContact.MailingStreet) return;
    setNewContact(c => ({
      ...c,
      MailingStreet:     selectedAccount.ShippingStreet     || selectedAccount.BillingStreet     || c.MailingStreet,
      MailingCity:       selectedAccount.ShippingCity       || selectedAccount.BillingCity       || c.MailingCity,
      MailingState:      selectedAccount.ShippingState      || selectedAccount.BillingState      || c.MailingState,
      MailingPostalCode: selectedAccount.ShippingPostalCode || selectedAccount.BillingPostalCode || c.MailingPostalCode,
    }));
    // Phone too if Account has one and Contact doesn't yet
    if (selectedAccount.Phone && !newContact.Phone) {
      setNewContact(c => ({...c, Phone: selectedAccount.Phone}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedAccountId]);

  // When Sales Type changes, also flip Stage to first allowed value for that RT
  const onSalesTypeChange = (newType) => {
    const rt = recordTypes.find(r => r.typeBinding === newType);
    setSalesDetails(d => ({
      ...d,
      Type: newType,
      StageName: rt?.salesProcess?.[0] || d.StageName,
    }));
  };

  // -------- search --------
  const accountMatches = React.useMemo(() => {
    if(customerMode !== 'search') return [];
    if(!search || search.length < 2) return [];
    const q = search.toLowerCase();
    const accts = ORG().query('Account', {});
    const contacts = ORG().query('Contact', {});
    const matches = new Set();
    for(const a of accts){
      if((a.Name||'').toLowerCase().includes(q) ||
         (a.Phone||'').includes(q) ||
         (a.BillingStreet||'').toLowerCase().includes(q) ||
         (a.ShippingStreet||'').toLowerCase().includes(q)){
        matches.add(a.Id);
      }
    }
    for(const c of contacts){
      const full = `${c.FirstName||''} ${c.LastName||''}`.toLowerCase();
      if(full.includes(q) ||
         (c.Email||'').toLowerCase().includes(q) ||
         (c.Phone||'').includes(q) ||
         (c.MobilePhone||'').includes(q)){
        if(c.AccountId) matches.add(c.AccountId);
      }
    }
    return Array.from(matches).slice(0, 6).map(id => ORG().get('Account', id)).filter(Boolean);
  }, [search, customerMode]);

  // For step 3 & 5: existing contacts on the selected Account
  const accountContacts = React.useMemo(() => {
    if(!selectedAccountId) return [];
    return ORG().query('Contact', {where: c => c.AccountId === selectedAccountId});
  }, [selectedAccountId]);

  // T8.I.F — Asset lookup (Step 5 Service): typeahead state + dropdown
  const [assetSearch, setAssetSearch] = React.useState('');
  const [assetDropdownOpen, setAssetDropdownOpen] = React.useState(false);

  // T8.I.C — typeahead candidates for Step 3 search mode. Filter live as
  // the CSR types — matches by First/Last/Email, scoped to the chosen
  // Account's contacts only (mirrors how SF Lookup filtering works).
  const contactSearchHits = React.useMemo(() => {
    if (contactMode !== 'search') return [];
    const q = contactSearch.trim().toLowerCase();
    if (!q) return accountContacts.slice(0, 8);   // recents-style prefilled list
    return accountContacts.filter(c => {
      const hay = `${c.FirstName||''} ${c.LastName||''} ${c.Email||''} ${c.Phone||''}`.toLowerCase();
      return hay.includes(q);
    }).slice(0, 8);
  }, [contactSearch, contactMode, accountContacts]);

  // For step 5 Service branch — show the Account's Assets so CSR can pick which
  // equipment the Case concerns.
  const assetsForAccount = React.useMemo(() => {
    if(!selectedAccountId) return [];
    return ORG().query('Asset', {where: a => a.AccountId === selectedAccountId});
  }, [selectedAccountId]);

  // -------- account creation (step 2 → step 3 transition) --------
  const createNewAccount = () => {
    // Account name: company name if provided, else the address (residential
    // convention where Account == physical location).
    const oneLineAddress = [
      newAccount.BillingStreet, newAccount.BillingCity,
      newAccount.BillingState,  newAccount.BillingPostalCode,
    ].filter(s => (s || '').trim()).join(' ').trim();
    const accountName = newAccount.Name?.trim() || oneLineAddress || 'New Account';

    const acct = org.create('Account', {
      Name:              accountName,
      Type:              newAccount.Type || 'Residential',
      Phone:             newAccount.Phone,
      BillingStreet:     newAccount.BillingStreet,
      BillingCity:       newAccount.BillingCity,
      BillingState:      newAccount.BillingState,
      BillingPostalCode: newAccount.BillingPostalCode,
      // Address autopop trigger mirrors Billing→Shipping if Shipping is blank,
      // but for explicitness we set both here so the contact-prefill in step 3
      // sees the address immediately.
      ShippingStreet:     newAccount.BillingStreet,
      ShippingCity:       newAccount.BillingCity,
      ShippingState:      newAccount.BillingState,
      ShippingPostalCode: newAccount.BillingPostalCode,
    });
    setSelectedAccountId(acct.Id);
    setSelectedContactId(null);
    setAccountCreatedThisFlow(true);
    pushToast({msg: `Account created: ${accountName}`, kind: 'info'});
  };

  // -------- contact creation (step 3 → step 4 transition) --------
  // Returns the contactId to use downstream (existing or just-created).
  const createNewContactIfNeeded = () => {
    if (selectedContactId) return selectedContactId;
    if (!newContact.FirstName?.trim() && !newContact.LastName?.trim()) return null;
    const fullName = [newContact.FirstName, newContact.LastName]
      .filter(s => (s || '').trim()).join(' ').trim() || 'Unknown';
    const ct = org.create('Contact', {
      AccountId: selectedAccountId,
      Name:      fullName,
      FirstName: newContact.FirstName || '',
      LastName:  newContact.LastName  || newContact.FirstName || 'Unknown',
      Phone:     newContact.Phone || null,
      MobilePhone: newContact.MobilePhone || null,
      Email:     newContact.Email || null,
      MailingStreet:     newContact.MailingStreet || null,
      MailingCity:       newContact.MailingCity || null,
      MailingState:      newContact.MailingState || null,
      MailingPostalCode: newContact.MailingPostalCode || null,
    });
    setSelectedContactId(ct.Id);
    setContactCreatedThisFlow(true);
    return ct.Id;
  };

  // -------- final submit --------
  const finalSubmit = () => {
    const contactId = createNewContactIfNeeded();
    const acct = selectedAccount;
    const contact = contactId ? ORG().get('Contact', contactId) : null;

    if(reason === 'Service'){
      const c = org.create('Case', {
        Subject:      serviceDetails.Subject || 'New service inquiry',
        Description:  serviceDetails.Description,
        Status:       'New',
        Priority:     serviceDetails.Priority,
        Origin:       serviceDetails.Origin,
        Reason:       serviceDetails.Reason,
        Type:         'Service',
        AccountId:    selectedAccountId,
        ContactId:    contactId,
        ContactPhone: contact?.Phone || contact?.MobilePhone || acct?.Phone || null,
        ContactEmail: contact?.Email || null,
        AssetId:      serviceDetails.AssetId || null,
        Brand__c:     brand,
        OwnerId:      '005000000000031',
      });
      pushToast({msg: 'Case created from intake', kind: 'success'});
      if(onCreated) onCreated('Case', c.Id);
      return;
    }

    if(reason === 'Purchase'){
      const rt = recordTypes.find(r => r.typeBinding === salesDetails.Type);
      // T8.K.H — Compute the auto-name client-side so the Opportunity
      // passes Name-required validation at create time. The opp-auto-name
      // automation (afterInsert) stays as a backstop for any other create
      // path that misses setting Name. Format mirrors the automation:
      //   "<Street> — <Inquiry_Type__c> — <YYYY,MM>"
      const computeAutoName = () => {
        const acct = selectedAccountId ? ORG().get('Account', selectedAccountId) : null;
        const street = acct?.ShippingStreet
                    || acct?.BillingStreet
                    || acct?.Name
                    || 'New Customer';
        const inquiry = salesDetails.Inquiry_Type__c || salesDetails.Type || '(unspecified)';
        const now = new Date();
        const ymm = `${now.getFullYear()},${String(now.getMonth() + 1).padStart(2, '0')}`;
        return `${street} — ${inquiry} — ${ymm}`;
      };
      const oppName = (salesDetails.Name && salesDetails.Name.trim())
        ? salesDetails.Name.trim()
        : computeAutoName();
      const opp = org.create('Opportunity', {
        Name:         oppName,
        AccountId:    selectedAccountId,
        ContactId:    contactId,
        StageName:    salesDetails.StageName,
        Type:         salesDetails.Type,
        RecordTypeId: rt ? rtIdByApiName(rt.apiName) : null,
        Amount:       salesDetails.Amount ? Number(salesDetails.Amount) : null,
        CloseDate:    salesDetails.CloseDate,
        Brand__c:     brand,
        // T8.I.G — Install_Complexity__c + Bid_Hours__c removed from
        // Customer Intake. Outside-sales fills these on the Opp record
        // page after they've walked the customer's site.
        // T8.K.B — Inquiry_Type__c captured at intake.
        Inquiry_Type__c: salesDetails.Inquiry_Type__c,
        // T8.K.C — Department__c set at intake.
        Department__c:   salesDetails.Department__c,
        Description:  salesDetails.Description,
        OwnerId:      '005000000000031',
      });
      pushToast({msg: `Opportunity created (${salesDetails.Type})`, kind: 'success'});
      if(onCreated) onCreated('Opportunity', opp.Id);
      return;
    }
  };

  // -------- step renders --------

  const renderStep1 = () => (
    <div className="modal-body">
      <div style={{padding: '0 0 12px 0', fontSize: 13, color: '#3e3e3c'}}>
        <strong>Step 1 of 5 — Brand</strong>
      </div>
      {/* T8.J — Brand becomes radio buttons. SF Radio Group elements
          don't support per-option subtext, so labels are name-only. */}
      <div role="radiogroup" style={{display: 'flex', flexDirection: 'column', gap: 8}}>
        {[
          {k: 'WES',  title: 'Washington Energy Services (WES)'},
          {k: 'Bobs', title: "Bob's Heating & Air Conditioning (Bob's)"},
        ].map(opt => (
          <label key={opt.k}
                 style={{display:'flex', alignItems:'center', gap:10, padding:'10px 14px',
                         border: brand === opt.k ? '2px solid #0070d2' : '1px solid #dddbda',
                         background: brand === opt.k ? '#eef4ff' : '#fff',
                         borderRadius: 4, cursor: 'pointer'}}>
            <input type="radio" name="intake-brand" value={opt.k}
                   checked={brand === opt.k}
                   onChange={() => setBrand(opt.k)}
                   style={{width:16, height:16, cursor:'pointer'}}/>
            <span style={{fontSize: 14, fontWeight: 600, color: '#16325c'}}>{opt.title}</span>
          </label>
        ))}
      </div>
      <div style={{marginTop: 14, fontSize: 11, color: '#706e6b', fontStyle: 'italic'}}>
        In production, brand defaults from the inbound channel (Dial Pad number for calls, email domain for inbound email). This picker is the POC stand-in.
      </div>
    </div>
  );

  const renderStep2 = () => (
    <div className="modal-body">
      <div style={{padding: '0 0 12px 0', fontSize: 13, color: '#3e3e3c'}}>
        <strong>Step 2 of 5 — Identify Customer</strong>
      </div>

      {/* T8.I.B — replaced pill-buttons with the SLDS toggle component
          Bobby uses in flows. Off (default) = Search existing.
          On = New Account. */}
      <div style={{display:'flex', alignItems:'center', gap:14, marginBottom:14, padding:'10px 12px', background:'#f3f3f3', border:'1px solid #dddbda', borderRadius:4}}>
        <span style={{fontSize:13, fontWeight:600, color: customerMode === 'search' ? '#16325c' : '#706e6b'}}>Search existing</span>
        <button type="button"
                className={'auto-toggle ' + (customerMode === 'new' ? 'on' : '')}
                aria-pressed={customerMode === 'new'}
                onClick={() => {
                  if (customerMode === 'search') {
                    setCustomerMode('new');
                    setSelectedAccountId(null);
                  } else {
                    setCustomerMode('search');
                    setAccountCreatedThisFlow(false);
                    setSelectedAccountId(null);
                  }
                }}>
          <span className="auto-toggle-track">
            <span className="auto-toggle-knob"></span>
          </span>
        </button>
        <span style={{fontSize:13, fontWeight:600, color: customerMode === 'new' ? '#16325c' : '#706e6b'}}>New Account</span>
      </div>

      {customerMode === 'search' && (
        <>
          {/* T8.J — use the standard LookupCombobox (same component
              record pages use). Bobby's directive: don't reinvent the
              search list, use the regular lookup field.
              T8.K.I — searchFields extends matching to Shipping/Billing
              address + Phone (Lola Fisher: "Customer's address is key —
              names overlap"). secondaryField=[Street, City] surfaces the
              address as the result row's secondary line so two Doug
              Quinns are visually distinct. */}
          <div className="dg-field">
            <div className="label">Account</div>
            <LookupCombobox
              value={selectedAccountId}
              onChange={(accId) => {
                setSelectedAccountId(accId);
                if (accId) {
                  // If exactly one Contact lives on the picked Account,
                  // pre-select it for Step 3 (legacy convenience).
                  const cts = ORG().query('Contact', {where: c => c.AccountId === accId});
                  setSelectedContactId(cts.length === 1 ? cts[0].Id : null);
                } else {
                  setSelectedContactId(null);
                }
              }}
              targetObj="Account"
              searchFields={['ShippingStreet', 'ShippingCity', 'BillingStreet', 'BillingCity', 'Phone']}
              secondaryField={['ShippingStreet', 'ShippingCity']}
              autoFocus
              placeholder="Search by name, address, or phone…"/>
          </div>
        </>
      )}

      {customerMode === 'new' && !accountCreatedThisFlow && (
        <>
          <div style={{padding:'10px 12px', background:'#f9f9f9', borderRadius:4, fontSize:12, color:'#3e3e3c', marginBottom:12}}>
            Create a new Account first. The Contact will be added in the next step with this Account's address auto-filled.
          </div>
          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:10}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Account / Company Name (optional)</div>
              <input className="ap-input" type="text" value={newAccount.Name}
                     placeholder="(blank for residential — Account named from address)"
                     onChange={e => setNewAccount({...newAccount, Name: e.target.value})}/>
            </div>
            <div className="dg-field">
              <div className="label">Type</div>
              <select className="ap-input" value={newAccount.Type}
                      onChange={e => setNewAccount({...newAccount, Type: e.target.value})}>
                {/* T8.I.A — Account.Type picklist:
                    Residential / Commercial / Builder / Property Manager / Realtor / Other.
                    Residential is the typical Customer Intake selection. */}
                <option value="Residential">Residential</option>
                <option value="Commercial">Commercial</option>
                <option value="Builder">Builder</option>
                <option value="Property Manager">Property Manager</option>
                <option value="Realtor">Realtor</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Phone</div>
              <input className="ap-input" type="text" value={newAccount.Phone}
                     onChange={e => setNewAccount({...newAccount, Phone: e.target.value})}/>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Street</div>
              <input className="ap-input" type="text" value={newAccount.BillingStreet}
                     onChange={e => setNewAccount({...newAccount, BillingStreet: e.target.value})}/>
            </div>
            <div className="dg-field">
              <div className="label">City</div>
              <input className="ap-input" type="text" value={newAccount.BillingCity}
                     onChange={e => setNewAccount({...newAccount, BillingCity: e.target.value})}/>
            </div>
            <div className="dg-field">
              <div className="label">State</div>
              <input className="ap-input" type="text" maxLength={2} value={newAccount.BillingState}
                     placeholder="WA"
                     onChange={e => setNewAccount({...newAccount, BillingState: e.target.value.toUpperCase()})}/>
            </div>
            <div className="dg-field">
              <div className="label">Zip</div>
              <input className="ap-input" type="text" value={newAccount.BillingPostalCode}
                     onChange={e => setNewAccount({...newAccount, BillingPostalCode: e.target.value})}/>
            </div>
          </div>
          <div style={{marginTop:14, display:'flex', justifyContent:'flex-end'}}>
            <button className="btn-primary" onClick={createNewAccount}
                    disabled={!newAccount.BillingStreet?.trim() && !newAccount.Name?.trim()}>
              Create Account
            </button>
          </div>
        </>
      )}

      {customerMode === 'new' && accountCreatedThisFlow && selectedAccountId && (
        <div style={{padding:'10px 12px', background:'#e3fcef', border:'1px solid #b1e6cf', borderRadius:4, fontSize:13, color:'#04844b'}}>
          <strong>Account created:</strong> {selectedAccount?.Name}<br/>
          <span style={{fontSize:11, color:'#04844b'}}>Click Next to add a Contact for this Account.</span>
        </div>
      )}
    </div>
  );

  const renderStep3 = () => {
    const selectedContactRec = selectedContactId ? ORG().get('Contact', selectedContactId) : null;
    return (
      <div className="modal-body">
        <div style={{padding: '0 0 12px 0', fontSize: 13, color: '#3e3e3c'}}>
          <strong>Step 3 of 5 — Contact</strong>
        </div>

        <div style={{padding:'8px 10px', background:'#f9f9f9', borderRadius:4, fontSize:12, color:'#3e3e3c', marginBottom:12}}>
          <strong>Account:</strong> {selectedAccount?.Name || '—'}{selectedAccount?.Phone ? ` · ${selectedAccount.Phone}` : ''}
        </div>

        {/* T8.I.C — Search/New toggle, same pattern as Step 2 */}
        <div style={{display:'flex', alignItems:'center', gap:14, marginBottom:14, padding:'10px 12px', background:'#f3f3f3', border:'1px solid #dddbda', borderRadius:4}}>
          <span style={{fontSize:13, fontWeight:600, color: contactMode === 'search' ? '#16325c' : '#706e6b'}}>Search existing</span>
          <button type="button"
                  className={'auto-toggle ' + (contactMode === 'new' ? 'on' : '')}
                  aria-pressed={contactMode === 'new'}
                  onClick={() => {
                    if (contactMode === 'search') {
                      setContactMode('new');
                      setSelectedContactId(null);
                      setContactSearch('');
                      setContactDropdownOpen(false);
                    } else {
                      setContactMode('search');
                      setContactCreatedThisFlow(false);
                      setSelectedContactId(null);
                    }
                  }}>
            <span className="auto-toggle-track">
              <span className="auto-toggle-knob"></span>
            </span>
          </button>
          <span style={{fontSize:13, fontWeight:600, color: contactMode === 'new' ? '#16325c' : '#706e6b'}}>New Contact</span>
        </div>

        {contactMode === 'search' && (
          <div className="dg-field" style={{marginBottom:12}}>
            <div className="label">Contact</div>
            {/* T8.J — use the standard LookupCombobox, scoped via filter
                to contacts on the selected Account. Behaves like a real
                Lightning lookup field. */}
            <LookupCombobox
              value={selectedContactId}
              onChange={(cid) => setSelectedContactId(cid)}
              targetObj="Contact"
              filter={c => !selectedAccountId || c.AccountId === selectedAccountId}
              placeholder={selectedAccount ? `Search Contacts on ${selectedAccount.Name}…` : 'Search Contacts…'}/>
          </div>
        )}

        {contactMode === 'new' && (
          <>
            <div style={{fontSize:12, fontWeight:600, color:'#16325c', marginBottom:6}}>
              New Contact details
            </div>
            <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:10}}>
              <div className="dg-field">
                <div className="label">First Name</div>
                <input className="ap-input" type="text" value={newContact.FirstName}
                       onChange={e => setNewContact({...newContact, FirstName: e.target.value})}/>
              </div>
              <div className="dg-field">
                <div className="label">Last Name</div>
                <input className="ap-input" type="text" value={newContact.LastName}
                       onChange={e => setNewContact({...newContact, LastName: e.target.value})}/>
              </div>
              <div className="dg-field">
                <div className="label">Phone</div>
                <input className="ap-input" type="text" value={newContact.Phone}
                       onChange={e => setNewContact({...newContact, Phone: e.target.value})}/>
              </div>
              <div className="dg-field">
                <div className="label">Mobile</div>
                <input className="ap-input" type="text" value={newContact.MobilePhone}
                       onChange={e => setNewContact({...newContact, MobilePhone: e.target.value})}/>
              </div>
              <div className="dg-field" style={{gridColumn:'span 2'}}>
                <div className="label">Email</div>
                <input className="ap-input" type="email" value={newContact.Email}
                       onChange={e => setNewContact({...newContact, Email: e.target.value})}/>
              </div>
              <div className="dg-field" style={{gridColumn:'span 2'}}>
                <div className="label">Mailing Street</div>
                <input className="ap-input" type="text" value={newContact.MailingStreet}
                       onChange={e => setNewContact({...newContact, MailingStreet: e.target.value})}/>
              </div>
              <div className="dg-field">
                <div className="label">City</div>
                <input className="ap-input" type="text" value={newContact.MailingCity}
                       onChange={e => setNewContact({...newContact, MailingCity: e.target.value})}/>
              </div>
              <div className="dg-field">
                <div className="label">State</div>
                <input className="ap-input" type="text" maxLength={2} value={newContact.MailingState}
                       onChange={e => setNewContact({...newContact, MailingState: e.target.value.toUpperCase()})}/>
              </div>
              <div className="dg-field">
                <div className="label">Zip</div>
                <input className="ap-input" type="text" value={newContact.MailingPostalCode}
                       onChange={e => setNewContact({...newContact, MailingPostalCode: e.target.value})}/>
              </div>
            </div>
            <div style={{marginTop:8, fontSize:11, color:'#706e6b', fontStyle:'italic'}}>
              Mailing address auto-fills from the Account's shipping address. Override or clear as needed.
            </div>
          </>
        )}
      </div>
    );
  };

  // Builder accounts don't take a Retail Opp or a Case through intake — NC opps
  // go through the "New NC Opportunity" button. Auto-select Skip on entry to
  // step 4 so the CSR can just create the account + contact and finish.
  React.useEffect(() => {
    if (step === 4 && reason === null) {
      const acc = selectedAccountId ? ORG().get('Account', selectedAccountId) : null;
      if (acc && acc.Type === 'Builder') setReason('Skip');
    }
  }, [step, selectedAccountId]);

  // Skip & Finish — the Account and Contact are already persisted in the step
  // 2→3 and 3→4 transitions, so this just confirms and exits without creating
  // an Opportunity or Case (the "bypass Purchase + Service" route).
  const skipFinish = () => {
    pushToast({ msg: 'Customer intake complete — account & contact saved. No opportunity or case created.', kind: 'success' });
    if (selectedAccountId && onCreated) onCreated('Account', selectedAccountId);
    else if (onClose) onClose();
  };

  const renderStep4 = () => {
    const acc = selectedAccountId ? ORG().get('Account', selectedAccountId) : null;
    const isBuilder = !!(acc && acc.Type === 'Builder');
    return (
    <div className="modal-body">
      <div style={{padding: '0 0 12px 0', fontSize: 13, color: '#3e3e3c'}}>
        <strong>Step 4 of 5 — Reason for Contact</strong>
      </div>
      {isBuilder && (
        <div className="flow-note" style={{marginBottom:12, background:'#eef4ff', borderColor:'#c9def5', color:'#16325c'}}>
          This is a <strong>Builder</strong> account — new-construction opportunities are created from the <strong>New NC Opportunity</strong> button, not here. <strong>Skip &amp; Finish</strong> to just save the account &amp; contact.
        </div>
      )}
      <div role="radiogroup" style={{display:'flex', flexDirection:'column', gap:8}}>
        {[
          {k: 'Service',  title: 'Service — create a Case'},
          {k: 'Purchase', title: 'Purchase — create an Opportunity'},
          {k: 'Skip',     title: 'Skip — no opportunity or case (account & contact only)'},
        ].map(opt => (
          <label key={opt.k}
                 style={{display:'flex', alignItems:'center', gap:10, padding:'12px 14px',
                         border: reason === opt.k ? '2px solid #0070d2' : '1px solid #dddbda',
                         background: reason === opt.k ? '#eef4ff' : '#fff',
                         borderRadius:4, cursor:'pointer'}}>
            <input type="radio" name="intake-reason" value={opt.k}
                   checked={reason === opt.k}
                   onChange={() => setReason(opt.k)}
                   style={{width:16, height:16, cursor:'pointer'}}/>
            <span style={{fontSize:14, fontWeight:600, color:'#16325c'}}>{opt.title}</span>
          </label>
        ))}
      </div>
    </div>
    );
  };

  const renderStep5 = () => (
    <div className="modal-body">
      <div style={{padding: '0 0 12px 0', fontSize: 13, color: '#3e3e3c'}}>
        {/* T8.I.D — header reflects the record being created */}
        <strong>
          Step 5 of 5 — {reason === 'Service' ? 'New Case Details' : reason === 'Purchase' ? 'New Opportunity Details' : 'Details'}
        </strong>
      </div>

      {reason === 'Service' && (() => {
        const ct = selectedContactId ? ORG().get('Contact', selectedContactId) : null;
        const ctName = ct ? `${ct.FirstName||''} ${ct.LastName||''}`.trim() :
                       newContact.FirstName || newContact.LastName ? `${newContact.FirstName||''} ${newContact.LastName||''}`.trim() : '—';
        const ctPhone = ct?.Phone || ct?.MobilePhone || newContact.Phone || newContact.MobilePhone || '—';
        const ctEmail = ct?.Email || newContact.Email || '—';
        return (
          <div className="dg" style={{gridTemplateColumns: '1fr 1fr', gap: 12}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Subject *</div>
              <input className="ap-input" type="text" value={serviceDetails.Subject}
                     onChange={e => setServiceDetails({...serviceDetails, Subject: e.target.value})}
                     placeholder="e.g., No heat — furnace not igniting"/>
            </div>
            <div className="dg-field">
              <div className="label">Contact Name</div>
              <input className="ap-input" type="text" readOnly value={ctName} style={{background:'#fafaf9'}}/>
            </div>
            <div className="dg-field">
              <div className="label">Contact Phone</div>
              <input className="ap-input" type="text" readOnly value={ctPhone} style={{background:'#fafaf9'}}/>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Contact Email</div>
              <input className="ap-input" type="text" readOnly value={ctEmail} style={{background:'#fafaf9'}}/>
            </div>
            <div className="dg-field">
              <div className="label">Reason</div>
              <select className="ap-input" value={serviceDetails.Reason}
                      onChange={e => setServiceDetails({...serviceDetails, Reason: e.target.value})}>
                {(SCHEMA().Case?.fields?.Reason?.picklistValues || []).map(v =>
                  <option key={v.fullName} value={v.fullName}>{v.label}</option>
                )}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Priority</div>
              <select className="ap-input" value={serviceDetails.Priority}
                      onChange={e => setServiceDetails({...serviceDetails, Priority: e.target.value})}>
                <option>Low</option><option>Medium</option><option>High</option><option>Critical</option>
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Origin</div>
              <select className="ap-input" value={serviceDetails.Origin}
                      onChange={e => setServiceDetails({...serviceDetails, Origin: e.target.value})}>
                {(SCHEMA().Case?.fields?.Origin?.picklistValues || []).map(v =>
                  <option key={v.fullName} value={v.fullName}>{v.label}</option>
                )}
              </select>
            </div>
            {/* T8.I.F — Asset is a real lookup (typeahead), filtered to the selected Account's assets. */}
            <div className="dg-field" style={{position:'relative'}}>
              <div className="label">Asset</div>
              {(() => {
                const selectedAsset = serviceDetails.AssetId ? ORG().get('Asset', serviceDetails.AssetId) : null;
                if (selectedAsset) {
                  return (
                    <div style={{display:'flex', alignItems:'center', gap:6, padding:'6px 8px', background:'#eef4ff', border:'1px solid #b8d3f7', borderRadius:4}}>
                      <span style={{flex:1, fontSize:13, color:'#032d60'}}>
                        {selectedAsset.Name}{selectedAsset.SerialNumber ? ' · '+selectedAsset.SerialNumber : ''}
                      </span>
                      <button type="button"
                              onClick={() => { setServiceDetails({...serviceDetails, AssetId: ''}); setAssetSearch(''); setAssetDropdownOpen(true); }}
                              style={{background:'transparent', border:'1px solid #b8d3f7', color:'#0070d2', padding:'2px 8px', borderRadius:3, cursor:'pointer', fontSize:11}}>
                        Change
                      </button>
                    </div>
                  );
                }
                const q = assetSearch.trim().toLowerCase();
                const hits = q
                  ? assetsForAccount.filter(a => `${a.Name||''} ${a.SerialNumber||''} ${a.Model__c||''}`.toLowerCase().includes(q))
                  : assetsForAccount;
                return (
                  <>
                    <input className="ap-input" type="text"
                           placeholder={assetsForAccount.length === 0 ? "(no assets on this account)" : "Search assets…"}
                           value={assetSearch}
                           disabled={assetsForAccount.length === 0}
                           onFocus={() => setAssetDropdownOpen(true)}
                           onChange={e => { setAssetSearch(e.target.value); setAssetDropdownOpen(true); }}/>
                    {assetDropdownOpen && hits.length > 0 && (
                      <div style={{position:'absolute', top:'100%', left:0, right:0, marginTop:2, background:'#fff', border:'1px solid #dddbda', borderRadius:4, maxHeight:200, overflowY:'auto', zIndex:20, boxShadow:'0 2px 6px rgba(0,0,0,.08)'}}>
                        {hits.slice(0, 8).map(a => (
                          <div key={a.Id}
                               onMouseDown={() => { setServiceDetails({...serviceDetails, AssetId: a.Id}); setAssetSearch(''); setAssetDropdownOpen(false); }}
                               style={{padding:'6px 10px', borderBottom:'1px solid #f0f0f0', cursor:'pointer', fontSize:13, color:'#080707'}}
                               onMouseEnter={e => e.currentTarget.style.background = '#f3f3f3'}
                               onMouseLeave={e => e.currentTarget.style.background = '#fff'}>
                            <div style={{fontWeight:600}}>{a.Name}</div>
                            {(a.SerialNumber || a.Model__c) && <div style={{fontSize:11, color:'#706e6b'}}>{[a.Model__c, a.SerialNumber].filter(Boolean).join(' · ')}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Description</div>
              <textarea className="ap-input" rows={4} value={serviceDetails.Description}
                        onChange={e => setServiceDetails({...serviceDetails, Description: e.target.value})}/>
            </div>
          </div>
        );
      })()}

      {reason === 'Purchase' && (
        <div className="dg" style={{gridTemplateColumns: '1fr 1fr', gap: 12}}>
          <div className="dg-field" style={{gridColumn:'span 2'}}>
            <div className="label">Opportunity Name</div>
            <input className="ap-input" type="text" value={salesDetails.Name}
                   onChange={e => setSalesDetails({...salesDetails, Name: e.target.value})}
                   placeholder="Auto: «Street» — «Inquiry Type» — «YYYY,MM» (leave blank to use)"/>
          </div>
          {/* T8.I.G — Type narrowed to Retail only. Other Opp types
              (Commercial / Solar / Solutions / NC) don't enter via
              Customer Intake; they have their own pathways. */}
          <div className="dg-field">
            <div className="label">Type</div>
            <select className="ap-input" value="Retail" disabled
                    onChange={() => {}}>
              <option value="Retail">Retail</option>
            </select>
          </div>
          {/* T8.K.B — Inquiry Type. What the customer originally called
              about. Distinct from Type (record-type-level) and from final
              sold scope. */}
          <div className="dg-field">
            <div className="label">Inquiry Type</div>
            <select className="ap-input" value={salesDetails.Inquiry_Type__c}
                    onChange={e => setSalesDetails({...salesDetails, Inquiry_Type__c: e.target.value})}>
              {(SCHEMA().Opportunity?.fields?.Inquiry_Type__c?.picklistValues || []).map(pv =>
                <option key={pv.fullName} value={pv.fullName}>{pv.label}</option>
              )}
            </select>
          </div>
          {/* T8.K.C — Department. Which division owns the Opp. */}
          <div className="dg-field">
            <div className="label">Department</div>
            <select className="ap-input" value={salesDetails.Department__c}
                    onChange={e => setSalesDetails({...salesDetails, Department__c: e.target.value})}>
              {(SCHEMA().Opportunity?.fields?.Department__c?.picklistValues || []).map(pv =>
                <option key={pv.fullName} value={pv.fullName}>{pv.label}</option>
              )}
            </select>
          </div>
          <div className="dg-field">
            <div className="label">Stage</div>
            <select className="ap-input" value={salesDetails.StageName}
                    onChange={e => setSalesDetails({...salesDetails, StageName: e.target.value})}>
              {(recordTypes.find(r => r.typeBinding === 'Retail')?.salesProcess || ['New','Qualification','Quoting','Negotiation/Review','Closed Won','Closed Lost']).map(s =>
                <option key={s} value={s}>{s}</option>
              )}
            </select>
          </div>
          <div className="dg-field">
            <div className="label">Amount</div>
            <input className="ap-input" type="number" min="0" step="100"
                   value={salesDetails.Amount}
                   onChange={e => setSalesDetails({...salesDetails, Amount: e.target.value})}/>
          </div>
          <div className="dg-field">
            <div className="label">Close Date</div>
            <input className="ap-input" type="date" value={salesDetails.CloseDate}
                   onChange={e => setSalesDetails({...salesDetails, CloseDate: e.target.value})}/>
          </div>
          {/* T8.I.G — Install Complexity + Bid Hours dropped from intake.
              Outside-sales fills these later once they've walked the site. */}
          <div className="dg-field" style={{gridColumn:'span 2'}}>
            <div className="label">Notes</div>
            <textarea className="ap-input" rows={3} value={salesDetails.Description}
                      onChange={e => setSalesDetails({...salesDetails, Description: e.target.value})}/>
          </div>
        </div>
      )}
    </div>
  );

  // Step gating: which step currently allows Next?
  const canAdvance = (() => {
    if(step === 1) return brand === 'WES' || brand === 'Bobs';
    if(step === 2) return !!selectedAccountId;
    if(step === 3) return !!selectedContactId
                       || !!(newContact.FirstName?.trim() || newContact.LastName?.trim())
                       || true; // contact is optional — allow skip
    if(step === 4) return reason !== null;
    if(step === 5) {
      if(reason === 'Service')  return serviceDetails.Subject?.trim();
      if(reason === 'Purchase') return true;
    }
    return false;
  })();

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 680, maxWidth: 820}}>
        <div className="modal-head">
          <span className="title">Customer Intake</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div style={{padding: '12px 20px 0', display: 'flex', gap: 8}}>
          {[1,2,3,4,5].map(n => (
            <div key={n} style={{
              flex: 1, height: 4, borderRadius: 2,
              background: n <= step ? '#0070d2' : '#dddbda'
            }}/>
          ))}
        </div>

        {step === 1 && renderStep1()}
        {step === 2 && renderStep2()}
        {step === 3 && renderStep3()}
        {step === 4 && renderStep4()}
        {step === 5 && renderStep5()}

        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          {step > 1 && (
            <button className="btn-secondary" onClick={() => setStep(step - 1)}>Back</button>
          )}
          {step < 4 && (
            <button className="btn-primary" disabled={!canAdvance}
                    onClick={() => setStep(step + 1)}>Next</button>
          )}
          {step === 4 && reason === 'Skip' && (
            <button className="btn-primary" onClick={skipFinish}>Skip &amp; Finish</button>
          )}
          {step === 4 && reason !== 'Skip' && (
            <button className="btn-primary" disabled={!canAdvance}
                    onClick={() => setStep(5)}>Next</button>
          )}
          {step === 5 && (
            <button className="btn-primary" disabled={!canAdvance}
                    onClick={finalSubmit}>Create</button>
          )}
        </div>
      </div>
    </div>
  );
}

function rtIdByApiName(apiName){
  const rt = ORG().query('RecordType', {where: r => r.DeveloperName === apiName})[0];
  return rt ? rt.Id : null;
}

function futureDateIso(daysFromNow){
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0,10);
}

registerComponent('CustomerIntakeFlow', CustomerIntakeFlow);
