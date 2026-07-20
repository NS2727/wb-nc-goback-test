# Picklist Consistency Check — 2026-05-07

Comparison of Picklist / MultiselectPicklist values in `engagements/wesbobs/schema.json` against the customer's Field & Object Index workbook (`miscellaneous/Bob's_WES Customer Copy Security & Object Index Workbook.xlsx`).

**Summary.** 17 field(s) match exactly · 51 POC-only · 17 differ · 0 workbook-only.

## 1. POC-only — workbook is blank

These came from the process diagram, Salesforce defaults, or this build pass. Backfill into the workbook so the next consistency run sees them in both places.

### `Account.Industry` — Industry
_workbook row 'Industry' Picklist Values is blank_

Schema values:

- Construction
- Real Estate
- Retail
- Residential
- Other

### `Case.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `Case.Language` — Language
_workbook row 'Language' Picklist Values is blank_

Schema values:

- Other

### `Case.Origin` — Case Origin
_workbook row 'Origin' Picklist Values is blank_

Schema values:

- Phone
- Email
- Web
- Walk-in
- Tech Field Visit
- FS Mobile App

### `Case.Priority` — Priority
_workbook row 'Priority' Picklist Values is blank_

Schema values:

- Low
- Medium
- High
- Critical

### `Case.Reason` — Case Reason
_workbook row 'Reason' Picklist Values is blank_

Schema values:

- Warranty
- Repair
- Replacement
- Other

### `Case.Status` — Status
_workbook row 'Status' Picklist Values is blank_

Schema values:

- New
- Working
- Escalated
- Pending Customer
- Closed

### `Case.Type` — Type
_workbook row 'Type' Picklist Values is blank_

Schema values:

- Service
- Estimate
- Warranty
- Maintenance Plan
- Question

### `Contact.Role__c` — Role
_no matching workbook row_

Schema values:

- Salesperson
- Purchasing
- Superintendent
- Project Manager
- Homeowner
- Office
- Estimator

### `Floor_Plan__c.Code_Year__c` — Code Year
_no matching workbook row_

Schema values:

- 2015
- 2018
- 2021

### `Floor_Plan__c.Primary_System_Type__c` — Primary System Type
_no matching workbook row_

Schema values:

- Heat Pump + Air Handler
- Gas Furnace + AC
- Ductless Multi-Split
- Ductless 1:1
- VRF

### `Floor_Plan__c.Status__c` — Status
_no matching workbook row_

Schema values:

- Active
- Retired
- Draft

### `Jurisdiction__c.Type__c` — Type
_no matching workbook row_

Schema values:

- City
- County
- Utility District
- HOA
- State

### `Lead.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `Lead.GenderIdentity` — Gender Identity
_workbook row 'GenderIdentity' Picklist Values is blank_

Schema values:

- Other

### `Lead.Pronouns` — Pronouns
_workbook row 'Pronouns' Picklist Values is blank_

Schema values:

- Other

### `Lead.Rating` — Rating
_workbook row 'Rating' Picklist Values is blank_

Schema values:

- Hot
- Warm
- Cold

### `Lead.Salutation` — Salutation
_no matching workbook row_

Schema values:

- Mr.
- Ms.
- Mrs.
- Dr.

### `Lead.Status` — Lead Status
_workbook row 'Status' Picklist Values is blank_

Schema values:

- Open - Not Contacted
- Working - Contacted
- Qualified
- Unqualified
- Closed - Converted
- Closed - Not Converted

### `Opportunity.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `Opportunity.Building_Type__c` — Building Type
_no matching workbook row_

Schema values:

- Custom Single Family
- Production Single Family
- Multi-Family
- Commercial

### `Opportunity.Code_Year__c` — Code Year
_no matching workbook row_

Schema values:

- 2015
- 2018
- 2021

### `Opportunity.ForecastCategoryName` — Forecase Category
_workbook row 'ForecastCategoryName' Picklist Values is blank_

Schema values:

- Other

### `Opportunity.LeadSource` — Lead Source
_workbook row 'LeadSource' Picklist Values is blank_

Schema values:

- Referral
- Website
- Phone Inquiry
- Existing Customer
- Partner

### `Opportunity.Type` — Type
_workbook row 'Type' Picklist Values is blank_

Schema values:

- New Construction - Production
- New Construction - Custom
- Retail
- Commercial
- Solar
- Solutions

### `Product2.Bid_Role__c` — Bid Role
_no matching workbook row_

Schema values:

- System Equipment
- System Supply
- Project Labor
- Project Option

### `Product2.Equipment_Type__c` — Equipment Type
_no matching workbook row_

Schema values:

- Heat Pump + Air Handler
- Furnace + AC
- Multi Head Ductless
- 1:1 Ductless
- VRF
- Strip Heat
- Tankless
- HP HWT
- Thermostat
- Filter
- Bath Fan
- ERV
- Cover
- Conversion Kit
- Other

### `Product2.Family` — Product Family
_no matching workbook row_

Schema values:

- Heat Pump
- Air Handler
- Furnace
- Coil
- Strip Heat
- Thermostat
- Water Heater
- Fan
- Accessory
- Supplies
- Labor
- Permit
- Note
- Mini-Split
- Electrical
- Filter
- Clearance

### `Product2.Fuel__c` — Fuel
_no matching workbook row_

Schema values:

- Electric
- Gas
- Dual Fuel
- NA

### `Product2.Manufacturer__c` — Manufacturer
_no matching workbook row_

Schema values:

- Bryant
- Daikin
- Mitsubishi
- Rinnai
- Ruud
- Honeywell
- Ecobee
- Nutone
- Panasonic
- ReVent
- Broan
- Shoemaker
- Bob's
- Other
- Carrier
- Coleman
- Tjernlund
- RGF

### `Product2.Pricing_Mode__c` — Pricing Mode
_no matching workbook row_

Schema values:

- Cost+Markup
- Labor
- Fixed

### `Product2.Project_Section__c` — Project Section
_no matching workbook row_

Schema values:

- Gas Piping
- Bath Fan Upgrade
- Permits Insurance Service
- Fans Venting Misc
- Tankless HWT
- Bundled Add-On

### `Quote.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `Quote.Quote_Type__c` — Quote Type
_no matching workbook row_

Schema values:

- Production - Bid Matrix
- Custom - Itemized
- Client-Facing
- Custom - Itemized v4

### `Quote.Status` — Status
_no matching workbook row_

Schema values:

- Draft
- In Review
- Presented
- Synced
- Accepted
- Rejected
- Superseded

### `QuoteLineItem.Bid_Role__c` — Bid Role
_no matching workbook row_

Schema values:

- System Equipment
- System Supply
- Project Labor
- Project Option

### `QuoteLineItem.Category__c` — Category
_no matching workbook row_

Schema values:

- Equipment
- Strip Heat
- Thermostat
- Supplies
- Accessory
- Fan
- Labor
- Permit
- Note

### `QuoteLineItem.Pricing_Mode__c` — Pricing Mode
_no matching workbook row_

Schema values:

- Cost+Markup
- Labor
- Fixed

### `QuoteLineItem.Project_Section__c` — Project Section
_no matching workbook row_

Schema values:

- Gas Piping
- Bath Fan Upgrade
- Permits Insurance Service
- Fans Venting Misc
- Tankless HWT
- Bundled Add-On

### `QuoteLineItem.System_Equipment_Type__c` — System Equipment Type
_no matching workbook row_

Schema values:

- Heat Pump + Air Handler
- Furnace + AC
- Multi Head Ductless
- 1:1 Ductless
- VRF
- Strip Heat
- Tankless
- HP HWT
- Thermostat
- Filter
- Bath Fan
- ERV
- Cover
- Conversion Kit
- Other

### `QuoteLineItem.System_Fuel__c` — System Fuel
_no matching workbook row_

Schema values:

- Electric
- Gas
- Dual Fuel
- NA

### `QuoteLineItem.System_Location__c` — System Location
_no matching workbook row_

Schema values:

- Main floor mechanical room
- Upper floor mechanical room
- Lower floor mechanical room
- Garage
- Closet
- Attic
- Outdoor

### `QuoteLineItem.System_Manufacturer__c` — System Manufacturer
_no matching workbook row_

Schema values:

- Bryant
- Daikin
- Mitsubishi
- Rinnai
- Ruud
- Honeywell
- Ecobee
- Nutone
- Panasonic
- ReVent
- Broan
- Shoemaker
- Bob's
- Other
- Carrier
- Coleman
- Tjernlund
- RGF

### `ServiceAppointment.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `ServiceAppointment.Company__c` — Company
_no matching workbook row_

Schema values:

- Bob's
- WES

### `WorkOrder.Brand__c` — Brand
_no matching workbook row_

Schema values:

- WES
- Bobs

### `WorkOrder.Job_Packet_Sections_Verified__c` — Job Packet Sections Verified
_no matching workbook row_

Schema values:

- BHA Retail Contract
- Full-System Contract
- Equipment Wiring Form
- Equipment Install Extras Form
- Retro Install Form
- Post-Install Forms
- Installer Checklist
- Job Site Information Sheet
- Pre-Inspection Site Visit
- Gas Piping Affidavit
- AC-FU Check Sheet
- AC-FU EQ Install Checklist
- Rebate Forms
- Customer Leave-Behind
- Wiring Sheet
- Install Info Sheet
- Hero Sheet
- Coil Box Model

### `WorkOrder.Permit_Status__c` — Permit Status
_no matching workbook row_

Schema values:

- Not Required
- Pending
- Submitted
- Approved
- Rejected

### `WorkOrder.Priority` — Priority
_workbook row 'Priority' Picklist Values is blank_

Schema values:

- Low
- Medium
- High
- Critical

### `WorkOrderLineItem.DurationType` — Duration Type
_workbook row 'DurationType' Picklist Values is blank_

Schema values:

- Other

### `WorkOrderLineItem.ServiceReportLanguage` — Service Report Language
_workbook row 'ServiceReportLanguage' Picklist Values is blank_

Schema values:

- Other


## 2. Differ — both have values

Schema preserves existing values per the binding rule (defaults preserve data and functionality). Reconcile by either updating the workbook to match, updating the schema to absorb the workbook values, or deciding which is canonical.

### `Account.Assigned_Warehouse__c` — Assigned Warehouse

| Side | Values |
|---|---|
| Schema | `Bothell`, `Fife`, `Seattle`, `Redmond` |
| Workbook | `Woodinville`, `Fife`, `Poulsbo`, `Lynnwood` |

Only in schema: `Bothell`, `Redmond`, `Seattle`
Only in workbook: `Lynnwood`, `Poulsbo`, `Woodinville`

### `Account.BNCWarranty` — BNC Warranty

| Side | Values |
|---|---|
| Schema | `Year`, `Year`, `Other (See Notes)` |
| Workbook | `1-Year`, `2-Year`, `None`, `Other (See Notes)` |

Only in schema: `Year`, `Year`
Only in workbook: `1-Year`, `2-Year`, `None`

### `Account.BNC_Warranty__c` — BNC Warranty

| Side | Values |
|---|---|
| Schema | `1-Year`, `2-Year`, `Lifetime` |
| Workbook | `1-Year`, `2-Year`, `None`, `Other (See Notes)` |

Only in schema: `Lifetime`
Only in workbook: `None`, `Other (See Notes)`

### `Account.Customer_Status__c` — Customer Status

| Side | Values |
|---|---|
| Schema | `Active`, `Prospect`, `Inactive`, `Churned` |
| Workbook | `Active`, `At Risk`, `Inactive`, `New`, `Lost` |

Only in schema: `Churned`, `Prospect`
Only in workbook: `At Risk`, `Lost`, `New`

### `Account.Primary_Service_Type__c` — Primary Service Type

| Side | Values |
|---|---|
| Schema | `HVAC`, `Electrical`, `Both` |
| Workbook | `HVAC`, `Electrical`, `Plumbing`, `IAQ`, `Generator`, `Solutions`, `Solar`, `Other` |

Only in schema: `Both`
Only in workbook: `Generator`, `IAQ`, `Other`, `Plumbing`, `Solar`, `Solutions`

### `Account.Service_Zone__c` — Service Zone

| Side | Values |
|---|---|
| Schema | `North-Bothell`, `South-Fife`, `Central-Seattle`, `East-Redmond`, `West-Kitsap` |
| Workbook | `North`, `South`, `Central` |

Only in schema: `Central-Seattle`, `East-Redmond`, `North-Bothell`, `South-Fife`, `West-Kitsap`
Only in workbook: `Central`, `North`, `South`

### `Account.WarrantyStatus` — Warranty Status

| Side | Values |
|---|---|
| Schema | `In Warranty`, `Expired`, `Unknown` |
| Workbook | `In Warranty`, `Expired`, `Unknown`, `None` |

Only in workbook: `None`

### `Contact.MembershipStatus` — Membership Status

| Side | Values |
|---|---|
| Schema | `Active`, `Expired`, `Cancelled` |
| Workbook | `Active`, `Expired`, `None`, `Cancelled` |

Only in workbook: `None`

### `Contact.MembershipType` — Membership Type

| Side | Values |
|---|---|
| Schema | `Filter Program`, `BGM Program`, `Other` |
| Workbook | `Filter Program`, `BGM Program`, `Other`, `None` |

Only in workbook: `None`

### `Lead.Industry` — Industry

| Side | Values |
|---|---|
| Schema | `Construction`, `Real Estate`, `Hospitality`, `Healthcare`, `Manufacturing`, `Retail`, `Education`, `Residential`, `Other` |
| Workbook | `Residential`, `Commercial`, `Builder`, `Property Manager`, `Realtor`, `Other` |

Only in schema: `Construction`, `Education`, `Healthcare`, `Hospitality`, `Manufacturing`, `Real Estate`, `Retail`
Only in workbook: `Builder`, `Commercial`, `Property Manager`, `Realtor`

### `Lead.LeadSource` — Lead Source

| Side | Values |
|---|---|
| Schema | `WES-Lead-SVC`, `Bobs-RBB-Warranty`, `Web`, `Phone Inquiry`, `Customer Referral`, `Builder Referral`, `Trade Show`, `Other` |
| Workbook | `Web Submission`, `Google Search`, `Social Media (Facebook`, `Instagram)`, `Truck`, `Exisiting Customer`, `Radio`, `EMail Campaign`, `Text Message`, `Referral (Customer)`, `Referral (Employee)`, `Referral (Friend/Family)` |

Only in schema: `Bobs-RBB-Warranty`, `Builder Referral`, `Customer Referral`, `Other`, `Phone Inquiry`, `Trade Show`, `WES-Lead-SVC`, `Web`
Only in workbook: `EMail Campaign`, `Exisiting Customer`, `Google Search`, `Instagram)`, `Radio`, `Referral (Customer)`, `Referral (Employee)`, `Referral (Friend/Family)`, `Social Media (Facebook`, `Text Message`, `Truck`, `Web Submission`

### `Opportunity.StageName` — Stage

| Side | Values |
|---|---|
| Schema | `Prospecting`, `Qualification`, `Needs Analysis`, `Proposal/Price Quote`, `Negotiation/Review`, `Closed Won`, `Closed Lost`, `New`, `Quoting`, `Inquiry`, `Site Analysis`, `Design`, `Contract Sent`, `Discovery`, `Solution Design` |
| Workbook | `Prospecting`, `Qualification`, `Needs Analysis`, `Value Proposition`, `Decision Makers`, `Perception Analysis`, `Proposal/Price Quote`, `Negotiation/Review`, `Closed Won`, `Closed Lost` |

Only in schema: `Contract Sent`, `Design`, `Discovery`, `Inquiry`, `New`, `Quoting`, `Site Analysis`, `Solution Design`
Only in workbook: `Decision Makers`, `Perception Analysis`, `Value Proposition`

### `ServiceAppointment.Department` — Department

| Side | Values |
|---|---|
| Schema | `Service`, `Retail`, `New Construction`, `Solar`, `Commercial`, `OSR` |
| Workbook | `Service`, `Plumbing`, `Electrical`, `Retail`, `Solutions`, `OSR` |

Only in schema: `Commercial`, `New Construction`, `Solar`
Only in workbook: `Electrical`, `Plumbing`, `Solutions`

### `ServiceAppointment.Department__c` — Department

| Side | Values |
|---|---|
| Schema | `Service`, `Retail`, `New Construction`, `Solar`, `Commercial`, `OSR`, `Plumbing`, `Electrical`, `Solutions` |
| Workbook | `Service`, `Plumbing`, `Electrical`, `Retail`, `Solutions`, `OSR` |

Only in schema: `Commercial`, `New Construction`, `Solar`

### `ServiceAppointment.Equipment__c` — Equipment Serviced

| Side | Values |
|---|---|
| Schema | `FU`, `AH`, `AC`, `MS`, `WH` |
| Workbook | `FU`, `AH`, `AC`, `MS` |

Only in schema: `WH`

### `ServiceAppointment.JobType` — Job Type

| Side | Values |
|---|---|
| Schema | `Administrative`, `Balance`, `Bid`, `Calibration`, `Complimentary Maintenance`, `Diagnose`, `Diagnose - No Cool`, `Diagnose - No Heat`, `Diagnose - No Hot Water`, `Drive Time`, `Dryer Vent Cleaning`, `Duct Cleaning`, `Duct Cleaning and Trim`, `Go Back`, `Home Visit`, `Install`, `Install - Calibration`, `Install - With Maintenance`, `Leak Check`, `Leak Repair`, `Low Volt Wiring`, `Maintenance - Multiple Equipment`, `Maintenance - Other Equipment`, `Maintenance - Basic`, `Maintenance - Level 2`, `Maintenance - Mini Split Deep Clean`, `Maintenance - Mini Split Diagnose`, `Maintenance - Mini Split`, `On Call - North`, `On Call - South`, `On Call - Central`, `Package - Duct Cleaning Only`, `Package - Maintenance Only`, `Performance Testing`, `Personal`, `Pick Up Parts`, `Pre-Inspection`, `PSE EB Bid`, `Rough In`, `Rough In - Performance Testing`, `Safety Meeting - Warehouse`, `Scheduling Notes`, `Special Services`, `Trade Damage`, `Training - Warehouse`, `Trim`, `Upgrade BGM3`, `Upgrade - In Field`, `Virtual Bid`, `Wait List` |
| Workbook | `Administrative`, `Apprentice`, `Critical Measure`, `Critical Measure - Combo Job`, `Diagnose - No Cool`, `Diagnose - No Heat`, `Drain Service`, `Dryer Vent Cleaning`, `Duct Cleaning`, `Duct Test`, `Electrical - Service`, `Electrical - Estimate`, `Electrical - Evaluation`, `Electrical - Furnace`, `Electrical - Generator`, `Electrical - Panel`, `Electrical - Portable Generator`, `Electrical - Pre-Inspection`, `Electrical - Remodel`, `Electrical - Solar`, `Electrical - Solutions`, `Finish Install`, `Install - Residential`, `Install - Overcapacity`, `Part Install`, `SNOPUD HPWH Install`, `Plumbing - Service`, `Plumbing - Inspection`, `Inspection`, `Pre-Inspection`, `Post-Inspection`, `Site Visit`, `Maintenance - Precision Tune-Up`, `Maintenance - Precision Tune-Up (Multiple Equipment)`, `Maintenance - Precision Tune-Up with Install`, `Maintenance - Precision Tune-Up with Issue`, `Maintenance - Mini Split Deep Clean`, `Package - Duct Only`, `Package - Maintenance Only`, `Service - Residential`, `Service - Overcapacity`, `Service - Warranty`, `Underground Service`, `Follow Up`, `Go Back`, `Pull Off`, `Return Visit`, `Sales Opportunity`, `SelfGen Opportunity`, `Invenotry`, `Order Review`, `Pre-Staging`, `Trade Damage Repair`, `Fleet Appointment`, `Warehouse - Fife`, `Warehouse - Lynnwood`, `Warehouse - Poulsbo`, `Warehouse - Woodinville`, `Training`, `Personal Activity`, `Scheduling Notes`, `Reserved` |

Only in schema: `Balance`, `Bid`, `Calibration`, `Complimentary Maintenance`, `Diagnose`, `Diagnose - No Hot Water`, `Drive Time`, `Duct Cleaning and Trim`, `Home Visit`, `Install`, `Install - Calibration`, `Install - With Maintenance`, `Leak Check`, `Leak Repair`, `Low Volt Wiring`, `Maintenance - Basic`, `Maintenance - Level 2`, `Maintenance - Mini Split`, `Maintenance - Mini Split Diagnose`, `Maintenance - Multiple Equipment`, `Maintenance - Other Equipment`, `On Call - Central`, `On Call - North`, `On Call - South`, `PSE EB Bid`, `Package - Duct Cleaning Only`, `Performance Testing`, `Personal`, `Pick Up Parts`, `Rough In`, `Rough In - Performance Testing`, `Safety Meeting - Warehouse`, `Special Services`, `Trade Damage`, `Training - Warehouse`, `Trim`, `Upgrade - In Field`, `Upgrade BGM3`, `Virtual Bid`, `Wait List`
Only in workbook: `Apprentice`, `Critical Measure`, `Critical Measure - Combo Job`, `Drain Service`, `Duct Test`, `Electrical - Estimate`, `Electrical - Evaluation`, `Electrical - Furnace`, `Electrical - Generator`, `Electrical - Panel`, `Electrical - Portable Generator`, `Electrical - Pre-Inspection`, `Electrical - Remodel`, `Electrical - Service`, `Electrical - Solar`, `Electrical - Solutions`, `Finish Install`, `Fleet Appointment`, `Follow Up`, `Inspection`, `Install - Overcapacity`, `Install - Residential`, `Invenotry`, `Maintenance - Precision Tune-Up`, `Maintenance - Precision Tune-Up (Multiple Equipment)`, `Maintenance - Precision Tune-Up with Install`, `Maintenance - Precision Tune-Up with Issue`, `Order Review`, `Package - Duct Only`, `Part Install`, `Personal Activity`, `Plumbing - Inspection`, `Plumbing - Service`, `Post-Inspection`, `Pre-Staging`, `Pull Off`, `Reserved`, `Return Visit`, `SNOPUD HPWH Install`, `Sales Opportunity`, `SelfGen Opportunity`, `Service - Overcapacity`, `Service - Residential`, `Service - Warranty`, `Site Visit`, `Trade Damage Repair`, `Training`, `Underground Service`, `Warehouse - Fife`, `Warehouse - Lynnwood`, `Warehouse - Poulsbo`, `Warehouse - Woodinville`

### `ServiceAppointment.Status` — Status

| Side | Values |
|---|---|
| Schema | `Scheduled`, `Confirmed`, `Dispatched`, `En Route`, `On Site`, `In Progress`, `Waiting on Parts`, `Return Trip Required`, `Completed`, `Cancelled`, `Cannot Complete`, `No Show` |
| Workbook | `Scheduled
Confirmed
Dispatched
In Route
On Site
In Progress
Waiting on Parts
Return Trip Required
Completed
Cancelled
Cannot Complete
No Show` |

Only in schema: `Cancelled`, `Cannot Complete`, `Completed`, `Confirmed`, `Dispatched`, `En Route`, `In Progress`, `No Show`, `On Site`, `Return Trip Required`, `Scheduled`, `Waiting on Parts`
Only in workbook: `Scheduled
Confirmed
Dispatched
In Route
On Site
In Progress
Waiting on Parts
Return Trip Required
Completed
Cancelled
Cannot Complete
No Show`


## 3. Workbook-only — POC has no values

_None._

## 4. Matched (informational)

17 field(s) match exactly:

- `Account.AccountSource` (12 values)
- `Account.AssignedWarehouse` (4 values)
- `Account.CustomerStatus` (5 values)
- `Account.MarketingSegment` (6 values)
- `Account.PreferredContactMethod` (3 values)
- `Account.PreferredServiceTime` (3 values)
- `Account.PrimaryServiceType` (8 values)
- `Account.ServiceZone` (3 values)
- `Account.SystemType` (10 values)
- `Account.Type` (6 values)
- `Opportunity.Install_Complexity` (3 values)
- `Opportunity.Install_Complexity__c` (3 values)
- `ServiceAppointment.RevenueType` (4 values)
- `ServiceAppointment.RevenueType__c` (4 values)
- `WorkOrder.Status` (9 values)
- `WorkOrderLineItem.Priority` (4 values)
- `WorkOrderLineItem.Status` (7 values)
