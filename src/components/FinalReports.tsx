import React, { useState, useMemo, useEffect } from 'react';
import { collection, onSnapshot, query, orderBy } from 'firebase/firestore';
import { firestore as db } from '../firebase';
import '../css/FinalReports.css';

// --- Types ---
export interface Incident {
  id: number;
  type: string;
  location: string;
  status: string;
  severity: string;
  reportedAt: string;
  assignedTo: string | null;
  description?: string;
  responseTime?: number;
}

interface FinalReportsProps {
  incidents: Incident[];
  setSelectedIncident?: (incident: Incident | null) => void;
}

export interface ReportDetails {
  reportId: string;
  incidentEvent: string;
  incidentReportId: string;
  incidentType: string;
  incidentDate: string;
  incidentLocation: string;
  isLoRa: boolean;
  responderName: string;
  agency: string;
  personnelCount: string;
  contactDetails: string;
  checkInLocation: string;
  checkInOther: string;
  ciResource: string;
  ciType: string;
  ciUnit: string;
  ciLeader: string;
  ciContact: string;
  ciRemarks: string;
  vehOperator: string;
  vehKind: string;
  vehType: string;
  vehPlate: string;
  vehFuel: string;
  vehCapability: string;
  male: string;
  female: string;
  ageRange: string;
  weightRange: string;
  capabilities: string;
  assignment: string;
  manifest: string;
  pointOfOrigin: string;
  departure: string;
  departureTime: string;
  arrivalTime: string;
  completionTime: string;
  qualifications: string;
  timePrepared: string;
  actionsTaken: string;
  assessment: string;
  affected: string;
  injured: string;
  rescued: string;
  evacuated: string;
  assistance: string;
  outcome: string;
  outcomeRemarks: string;
  submittedBy: string;
  submittedAt: string;
  photoUrls: string[];
}

// --- Patient Assessment (submitted from the responder mobile app) ---
export interface PatientVital {
  time: string;
  breathing: string;
  pulse: string;
  consciousLevel: string;
  observations: string;
}

export interface PatientInjuryLocation {
  bodySide: string;
  bodyPart: string;
  details: string;
}

export interface PatientDetails {
  reportId: string;
  incidentId: string;
  date: string;
  location: string;
  timeIn: string;
  familyName: string;
  givenName: string;
  sex: string;
  dob: string;
  age: string;
  address: string;
  telephone: string;
  allergies: string;
  medications: string;
  whatHappened: string;
  witFamily: string;
  witGiven: string;
  witPhone: string;
  history: string[];
  mediAlert: string;
  historyOther: string;
  vitals: PatientVital[];
  injuries: string[];
  injuryLocations: PatientInjuryLocation[];
  treatment: string;
  refused: string;
  refusedWitness: string;
  discharge: string;
  dischargeOther: string;
  firstAider: string;
  timeOut: string;
  drRn: string;
  submittedAt: string;
}

type ReportTypeName = 'Final Incident Report' | 'Patient Assessment';

interface ReportCase {
  id: string;
  originalId: number;
  reportType: ReportTypeName;
  type: string;
  location: string;
  reportedBy: string;
  responder: string;
  datetime: string;
  rawDate: Date;
  status: 'pending' | 'review' | 'incomplete' | 'ready' | 'completed';
  dispatch: string;
  arrival: string;
  resolution: string;
  description: string;
  actions: string;
  resources: string;
  casualties: string;
  evidence: number;
  remarks: string;
  details: ReportDetails | null;
  patient: PatientDetails | null;
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending review',
  review: 'Under review',
  incomplete: 'Incomplete',
  ready: 'Ready to generate',
  completed: 'Completed',
};

const CHECK_IN_OPTIONS = ['Base', 'Camp', 'Staging Area', 'ICP'];

// Patient assessment form options (same as the mobile app)
const MEDICAL_HISTORY = [
  'Not Known',
  'Nil',
  'Other',
  'Asthma',
  'Epilepsy',
  'Cardiac',
  'Hypertension',
  'Diabetic',
  'Loss of Consciousness',
  'Medi Alert',
];

const INJURY_TYPES: [string, string][] = [
  ['Abrasion', 'A'],
  ['Bleeding', 'Bl'],
  ['Burns', 'Bu'],
  ['Contusion', 'C'],
  ['Deformity', 'D'],
  ['Fracture', 'F'],
  ['Laceration', 'L'],
  ['Pain', 'P'],
  ['Swelling', 'S'],
  ['Tenderness', 'T'],
];

const DISCHARGE_OPTIONS = [
  'Ambulance',
  'Sent to Hospital',
  'Sent Home',
  'Returned to Work',
  'Other',
];

// Number of reports shown per page
const PAGE_SIZE = 10;

// --- Incident type filter (dropdown) ---
const TYPE_FILTERS = [
  'Flood Rescue',
  'Firetruck',
  'Road Assistance',
  'Ambulance',
  'Police',
  'Fire',
  'Flood',
  'Crime',
  'Medical',
  'Accident',
];
const TYPE_FILTER_OPTIONS = [...TYPE_FILTERS, 'Other'];

// --- Report type filter (dropdown) ---
const REPORT_TYPE_OPTIONS: ReportTypeName[] = [
  'Final Incident Report',
  'Patient Assessment',
];

const TYPE_MATCHERS: Record<string, (t: string) => boolean> = {
  'Flood Rescue': (t) => t.includes('flood') && t.includes('rescue'),
  Firetruck: (t) => /fire\s?-?truck/.test(t),
  'Road Assistance': (t) => t.includes('road'),
  Ambulance: (t) => t.includes('ambulance'),
  Police: (t) => /(police|pnp)/.test(t),
  Fire: (t) => t.includes('fire') && !/fire\s?-?truck/.test(t),
  Flood: (t) => t.includes('flood') && !t.includes('rescue'),
  Crime: (t) => /(crime|theft|robbery|shooting|violence)/.test(t),
  Medical: (t) => t.includes('medical'),
  Accident: (t) => /(accident|crash|vehic)/.test(t),
};

// '' = all types; 'Other' = anything that matches none of the listed types
const matchesTypeFilter = (type: string, filter: string) => {
  if (!filter) return true;
  const t = (type || '').toLowerCase();
  if (filter === 'Other') return !TYPE_FILTERS.some((k) => TYPE_MATCHERS[k](t));
  return TYPE_MATCHERS[filter] ? TYPE_MATCHERS[filter](t) : true;
};

// Lowercase and strip everything except letters/digits so that
// "fr 20261121" still matches "FR-20261121-A1B2C3"
const normId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// --- Icons ---
const Icons = {
  download: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  ),
  print: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  ),
  search: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  ),
  back: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  ),
  chevron: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  ),
  calendar: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
      <line x1="16" y1="2" x2="16" y2="6"></line>
      <line x1="8" y1="2" x2="8" y2="6"></line>
      <line x1="3" y1="10" x2="21" y2="10"></line>
    </svg>
  ),
};

// --- List helpers ---
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

// Maps an incident type to a color class (see .fr-type-badge.type-* in the CSS)
const typeClass = (type: string) => {
  const t = (type || '').toLowerCase();
  if (t.includes('flood')) return 'type-flood';
  if (t.includes('fire')) return 'type-fire';
  if (t.includes('medical') || t.includes('ambulance')) return 'type-medical';
  if (t.includes('earthquake')) return 'type-earthquake';
  if (t.includes('typhoon') || t.includes('storm')) return 'type-typhoon';
  if (t.includes('landslide')) return 'type-landslide';
  if (t.includes('police') || t.includes('crime') || t.includes('theft'))
    return 'type-police';
  if (t.includes('vehic') || t.includes('accident') || t.includes('crash'))
    return 'type-accident';
  if (t.includes('rescue')) return 'type-rescue';
  return 'type-unknown';
};

// --- Date helpers (local time; avoids UTC day-shifts from toISOString) ---
const pad = (n: number) => String(n).padStart(2, '0');
const toYMD = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

// Safely turn a Firestore Timestamp / Date / string / number into a Date
const toDateSafe = (v: any): Date | null => {
  if (!v) return null;
  if (typeof v.toDate === 'function') return v.toDate();
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === 'object' && typeof v.seconds === 'number')
    return new Date(v.seconds * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

// All report dates are shown in Philippine time, whatever the viewer's device uses
const PH_TZ = 'Asia/Manila';

// YYYY-MM-DD in Philippine time (matches what the list displays)
const toPHYMD = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: PH_TZ });

const fmtDateTime = (d: Date | null) =>
  d
    ? d.toLocaleString('en-PH', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: PH_TZ,
      })
    : '—';

const fmtDate = (d: Date | null) =>
  d
    ? d.toLocaleDateString('en-PH', { dateStyle: 'medium', timeZone: PH_TZ })
    : '—';

const fmtTime = (d: Date | null) =>
  d
    ? d.toLocaleTimeString('en-PH', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: PH_TZ,
      })
    : '—';

// --- Calendar popover (opens directly under the date pill) ---
const CalendarPopover: React.FC<{
  value: string; // 'YYYY-MM-DD', a range string, or ''
  onSelect: (ymd: string) => void;
  onClear: () => void;
  onClose: () => void;
}> = ({ value, onSelect, onClear, onClose }) => {
  const selected = value.length === 10 ? value : '';
  const todayStr = toPHYMD(new Date());

  const [view, setView] = useState<Date>(() => {
    const base = selected ? new Date(selected + 'T00:00:00') : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  const shiftMonth = (delta: number) =>
    setView((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));

  // 6 weeks x 7 days, starting on the Sunday before the 1st
  const cells = useMemo(() => {
    const start = new Date(
      view.getFullYear(),
      view.getMonth(),
      1 - view.getDay()
    );
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate() + i
      );
      return { d, ymd: toYMD(d), inMonth: d.getMonth() === view.getMonth() };
    });
  }, [view]);

  return (
    <>
      {/* click-outside backdrop */}
      <div className="fr-cal-backdrop" onClick={onClose} />

      <div className="fr-cal" role="dialog" aria-label="Select date">
        <div className="fr-cal-head">
          <span className="fr-cal-month">
            {view.toLocaleDateString('en-US', {
              month: 'long',
              year: 'numeric',
            })}{' '}
            ▾
          </span>
          <div className="fr-cal-nav">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
            >
              ↓
            </button>
          </div>
        </div>

        <div className="fr-cal-grid">
          {DOW.map((d) => (
            <div key={d} className="fr-cal-dow">
              {d}
            </div>
          ))}
          {cells.map(({ d, ymd, inMonth }) => (
            <button
              type="button"
              key={ymd}
              className={
                'fr-cal-day' +
                (inMonth ? '' : ' out') +
                (ymd === todayStr ? ' today' : '') +
                (ymd === selected ? ' selected' : '')
              }
              onClick={() => onSelect(ymd)}
            >
              {d.getDate()}
            </button>
          ))}
        </div>

        <div className="fr-cal-foot">
          <button type="button" onClick={onClear}>
            Clear
          </button>
          <button type="button" onClick={() => onSelect(todayStr)}>
            Today
          </button>
        </div>
      </div>
    </>
  );
};

// --- Form helpers ---
const dash = (s?: string) => (s && s.trim() ? s : '—');
const sameText = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

// A personnel count counts as "marked" when it is filled in and not zero
const isMarked = (v?: string) => !!v && v.trim() !== '' && v.trim() !== '0';

const FormCell: React.FC<{
  label: string;
  value?: string;
  wide?: boolean;
}> = ({ label, value, wide }) => (
  <div className={`frd-cell ${wide ? 'wide' : ''}`}>
    <span className="frd-label">{label}</span>
    <span className="frd-value">{dash(value)}</span>
  </div>
);

const FormSection: React.FC<{
  n: number;
  title: string;
  cols?: number;
  children: React.ReactNode;
}> = ({ n, title, cols = 4, children }) => (
  <section className="frd-section">
    <h5 className="frd-section-head">
      {n}. {title}
    </h5>
    <div
      className="frd-grid"
      style={{ ['--cols' as any]: cols } as React.CSSProperties}
    >
      {children}
    </div>
  </section>
);

const FormCheck: React.FC<{ checked: boolean; label: string }> = ({
  checked,
  label,
}) => (
  <div className={`frd-check ${checked ? 'on' : ''}`}>
    <span className="frd-box">{checked ? '✓' : ''}</span>
    {label}
  </div>
);

const ResponderFinalReportForm: React.FC<{ d: ReportDetails }> = ({ d }) => {
  const otherChecked = sameText(d.checkInLocation, 'Other') || !!d.checkInOther;

  return (
    <div className="frd-doc">
      <header className="frd-title-bar">
        <div>
          <div className="frd-org">NAGA READY · CDRRMO — Naga City</div>
          <h4 className="frd-title">Responder Final Report</h4>
        </div>
        <span className="frd-tag">{d.reportId}</span>
      </header>

      <FormSection n={1} title="Incident information">
        <FormCell
          label={d.isLoRa ? 'Vehicle Name' : 'Incident / Event'}
          value={d.incidentEvent}
        />
        <FormCell label="Incident Report ID" value={d.incidentReportId} />
        <FormCell
          label={d.isLoRa ? 'Vehicle Type' : 'Incident Type'}
          value={d.incidentType}
        />
        <FormCell label="Incident Date" value={d.incidentDate} />
        <FormCell label="Incident Location" value={d.incidentLocation} wide />
      </FormSection>

      <FormSection n={2} title="Responder information" cols={2}>
        <FormCell label="Responder / Team Leader" value={d.responderName} />
        <FormCell label="Agency / Office" value={d.agency} />
        <FormCell label="Contact Details" value={d.contactDetails} wide />
      </FormSection>

      <section className="frd-section">
        <h5 className="frd-section-head">3. Check-in location</h5>
        <div className="frd-checks">
          {CHECK_IN_OPTIONS.map((o) => (
            <FormCheck
              key={o}
              label={o}
              checked={sameText(d.checkInLocation, o)}
            />
          ))}
          <FormCheck
            label={`Other: ${d.checkInOther || '____________'}`}
            checked={otherChecked}
          />
        </div>
      </section>

      <FormSection n={4} title="Check-in information" cols={6}>
        <FormCell label="Resource" value={d.ciResource} />
        <FormCell label="Type" value={d.ciType} />
        <FormCell label="Resource / Unit" value={d.ciUnit} />
        <FormCell label="Leader" value={d.ciLeader} />
        <FormCell label="Contact" value={d.ciContact} />
        <FormCell label="Remarks" value={d.ciRemarks} />
      </FormSection>

      <FormSection n={5} title="Personnel information" cols={3}>
        <div className="frd-cell">
          <span className="frd-label">Male</span>
          <FormCheck checked={isMarked(d.male)} label="" />
        </div>
        <div className="frd-cell">
          <span className="frd-label">Female</span>
          <FormCheck checked={isMarked(d.female)} label="" />
        </div>
        <FormCell label="Weight Range" value={d.weightRange} />
      </FormSection>

      <FormSection n={6} title="Other information" cols={3}>
        <FormCell label="Incident Assignment" value={d.assignment} />
        <FormCell label="Manifest" value={d.manifest} />
        <FormCell label="Point of Origin" value={d.pointOfOrigin} />
        <FormCell label="Departure Time" value={d.departureTime} />
        <FormCell label="Arrival Time" value={d.arrivalTime} />
        <FormCell label="Completion Time" value={d.completionTime} />
      </FormSection>

      <FormSection n={7} title="Additional details" cols={1}>
        <FormCell label="Time Prepared" value={d.timePrepared} />
      </FormSection>

      <FormSection n={8} title="Final report">
        <FormCell label="Persons Affected" value={d.affected} />
        <FormCell label="Injured" value={d.injured} />
        <FormCell label="Rescued" value={d.rescued} />
        <FormCell label="Evacuated" value={d.evacuated} />
      </FormSection>

      <section className="frd-section">
        <h5 className="frd-section-head">Final outcome</h5>
        <div className="frd-checks">
          <FormCheck label="Resolved" checked={true} />
        </div>
      </section>

      {/* Photos the responder attached when sending the final report */}
      <section className="frd-section">
        <h5 className="frd-section-head">Incident photos</h5>
        {d.photoUrls.length > 0 ? (
          <div className="frd-photos">
            {d.photoUrls.map((url, i) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="frd-photo"
              >
                <img src={url} alt={`Incident photo ${i + 1}`} />
              </a>
            ))}
          </div>
        ) : (
          <div className="frd-cell">
            <span className="frd-value">No photos attached.</span>
          </div>
        )}
      </section>

      <FormSection n={9} title="Submitted by" cols={3}>
        <FormCell label="Responder Name" value={d.submittedBy} />
        <div className="frd-cell">
          <span className="frd-label">Signature</span>
          <span className="frd-sign" />
        </div>
        <FormCell label="Date & Time Submitted" value={d.submittedAt} />
      </FormSection>
    </div>
  );
};

// ============================================================
// Patient Assessment — on-screen form
// ============================================================
const PatientReportForm: React.FC<{ p: PatientDetails }> = ({ p }) => {
  const historyOn = (o: string) => p.history.some((h) => sameText(h, o));
  const injuryOn = (o: string) => p.injuries.some((h) => sameText(h, o));

  return (
    <div className="frd-doc">
      <header className="frd-title-bar">
        <div>
          <div className="frd-org">NAGA READY · CDRRMO — Naga City</div>
          <h4 className="frd-title">Workplace Patient Report</h4>
          <span className="frd-type-label">PATIENT REPORT · CONFIDENTIAL</span>
        </div>
        <span className="frd-tag">{p.reportId}</span>
      </header>

      <FormSection n={1} title="Incident information" cols={3}>
        <FormCell label="Date" value={p.date} />
        <FormCell label="Workplace / Location" value={p.location} />
        <FormCell label="Time In" value={p.timeIn} />
      </FormSection>

      <FormSection n={2} title="Patient information" cols={4}>
        <FormCell label="Patient's Family Name" value={p.familyName} />
        <FormCell label="Given Name" value={p.givenName} />
        <FormCell label="Sex" value={p.sex} />
        <FormCell label="DOB" value={p.dob} />
        <FormCell label="Patient's Address" value={p.address} />
        <FormCell label="Age" value={p.age} />
        <FormCell label="Telephone" value={p.telephone} />
      </FormSection>

      <FormSection n={3} title="Medical information" cols={2}>
        <FormCell label="Allergies?" value={p.allergies} />
        <FormCell label="Medications?" value={p.medications} />
        <FormCell
          label="What happened? How, where and when?"
          value={p.whatHappened}
          wide
        />
      </FormSection>

      <FormSection n={4} title="Witness information" cols={3}>
        <FormCell label="Witness Family Name" value={p.witFamily} />
        <FormCell label="Given Names" value={p.witGiven} />
        <FormCell label="Telephone" value={p.witPhone} />
      </FormSection>

      <section className="frd-section">
        <h5 className="frd-section-head">5. Past medical history</h5>
        <div className="frd-checks">
          {MEDICAL_HISTORY.map((o) => (
            <FormCheck key={o} label={o} checked={historyOn(o)} />
          ))}
        </div>
        <div className="frd-grid" style={{ ['--cols' as any]: 2 } as React.CSSProperties}>
          <FormCell label="Medi Alert – What?" value={p.mediAlert} />
          <FormCell label="Other – Specify" value={p.historyOther} />
        </div>
      </section>

      <FormSection n={6} title="Vital signs monitoring" cols={5}>
        {p.vitals.length === 0 && (
          <FormCell label="Vital signs" value="" wide />
        )}
        {p.vitals.map((v, i) => (
          <React.Fragment key={i}>
            <FormCell label={`Time (${i + 1})`} value={v.time} />
            <FormCell label="Breathing" value={v.breathing} />
            <FormCell label="Pulse" value={v.pulse} />
            <FormCell label="Conscious Level" value={v.consciousLevel} />
            <FormCell label="Other Observations" value={v.observations} />
          </React.Fragment>
        ))}
      </FormSection>

      <section className="frd-section">
        <h5 className="frd-section-head">7. Injury assessment</h5>
        <div className="frd-checks">
          {INJURY_TYPES.map(([name, code]) => (
            <FormCheck
              key={name}
              label={`${code} — ${name}`}
              checked={injuryOn(name)}
            />
          ))}
        </div>
        <div className="frd-grid" style={{ ['--cols' as any]: 3 } as React.CSSProperties}>
          {p.injuryLocations.length === 0 && (
            <FormCell label="Body Injury Location" value="" wide />
          )}
          {p.injuryLocations.map((l, i) => (
            <React.Fragment key={i}>
              <FormCell label="Body Side" value={l.bodySide} />
              <FormCell label="Injured Body Part" value={l.bodyPart} />
              <FormCell label="Injury Details" value={l.details} />
            </React.Fragment>
          ))}
        </div>
      </section>

      <FormSection n={8} title="Treatment" cols={1}>
        <FormCell label="Treatment" value={p.treatment} />
      </FormSection>

      <FormSection n={9} title="Refused treatment" cols={2}>
        <FormCell label="Refused Treatment?" value={p.refused} />
        <FormCell label="Witness" value={p.refusedWitness} />
      </FormSection>

      <section className="frd-section">
        <h5 className="frd-section-head">10. Discharge information</h5>
        <div className="frd-checks">
          {DISCHARGE_OPTIONS.map((o) => (
            <FormCheck
              key={o}
              label={o === 'Other' && p.dischargeOther ? `Other: ${p.dischargeOther}` : o}
              checked={sameText(p.discharge, o)}
            />
          ))}
        </div>
      </section>

      <FormSection n={11} title="Personnel information" cols={4}>
        <FormCell label="First Aider Name" value={p.firstAider} />
        <div className="frd-cell">
          <span className="frd-label">Signature</span>
          <span className="frd-sign" />
        </div>
        <FormCell label="Time Out" value={p.timeOut} />
        <FormCell label="DR. or RN." value={p.drRn} />
      </FormSection>

      <FormSection n={12} title="Submitted" cols={2}>
        <FormCell label="Report ID" value={p.reportId} />
        <FormCell label="Date & Time Submitted" value={p.submittedAt} />
      </FormSection>
    </div>
  );
};

// ============================================================
// Print-only layout (used when you click Download / Print).
// Hidden on screen; the CSS shows it only in print / Save as PDF.
// ============================================================
const PrintCell: React.FC<{
  label: string;
  value?: string;
  span?: number;
}> = ({ label, value, span }) => (
  <div
    className="frp-cell"
    style={span ? { gridColumn: `span ${span}` } : undefined}
  >
    <span className="frp-label">{label}</span>
    <span className="frp-value">{dash(value)}</span>
  </div>
);

const PrintSection: React.FC<{
  n: number;
  title: string;
  cols?: number;
  template?: string;
  children: React.ReactNode;
}> = ({ n, title, cols = 4, template, children }) => (
  <section className="frp-section">
    <h5 className="frp-head">
      {n}. {title}
    </h5>
    <div
      className="frp-grid"
      style={{ gridTemplateColumns: template ?? `repeat(${cols}, 1fr)` }}
    >
      {children}
    </div>
  </section>
);

const PrintBox: React.FC<{ checked: boolean; label: string }> = ({
  checked,
  label,
}) => (
  <span className="frp-check">
    <span className="frp-box">{checked ? '✓' : ''}</span>
    {label}
  </span>
);

const PrintReport: React.FC<{ d: ReportDetails }> = ({ d }) => {
  const otherChecked = sameText(d.checkInLocation, 'Other') || !!d.checkInOther;
  const sex = [isMarked(d.male) && 'Male', isMarked(d.female) && 'Female']
    .filter(Boolean)
    .join(', ');

  return (
    <div className="frp-doc">
      <header className="frp-title-block">
        <div className="frp-org">NAGA READY | CDRRMO — NAGA CITY</div>
        <h1 className="frp-title">Responder Final Report</h1>
        <div className="frp-sub">EMERGENCY RESPONSE OPERATIONS RECORD</div>
      </header>

      <PrintSection
        n={1}
        title="Incident information"
        template="1fr 1.9fr 1fr 1.2fr"
      >
        <PrintCell
          label={d.isLoRa ? 'Vehicle Name' : 'Incident / Event'}
          value={d.incidentEvent}
        />
        <PrintCell label="Incident Report ID" value={d.incidentReportId} />
        <PrintCell
          label={d.isLoRa ? 'Vehicle Type' : 'Incident Type'}
          value={d.incidentType}
        />
        <PrintCell label="Incident Date" value={d.incidentDate} />
        <PrintCell
          label="Incident Location"
          value={d.incidentLocation}
          span={4}
        />
      </PrintSection>

      <PrintSection n={2} title="Responder information" cols={2}>
        <PrintCell label="Responder / Team Leader" value={d.responderName} />
        <PrintCell label="Agency / Office" value={d.agency} />
        <PrintCell label="Contact Details" value={d.contactDetails} span={2} />
      </PrintSection>

      <section className="frp-section">
        <h5 className="frp-head">3. Check-in &amp; resource details</h5>
        <div className="frp-checkrow">
          <span className="frp-label">CHECK-IN LOCATION</span>
          {CHECK_IN_OPTIONS.map((o) => (
            <PrintBox
              key={o}
              label={o}
              checked={sameText(d.checkInLocation, o)}
            />
          ))}
          <PrintBox
            label={`Other: ${d.checkInOther || '________'}`}
            checked={otherChecked}
          />
        </div>
        <div
          className="frp-grid"
          style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}
        >
          <PrintCell label="Resource" value={d.ciResource} />
          <PrintCell label="Type" value={d.ciType} />
          <PrintCell label="Resource / Unit" value={d.ciUnit} />
          <PrintCell label="Leader" value={d.ciLeader} />
          <PrintCell label="Contact" value={d.ciContact} />
          <PrintCell label="Remarks" value={d.ciRemarks} />
        </div>
      </section>

      <PrintSection n={4} title="Personnel & assignment" cols={3}>
        <PrintCell label="Personnel" value={sex} />
        <PrintCell label="Weight Range" value={d.weightRange} />
        <PrintCell label="Incident Assignment" value={d.assignment} />
        <PrintCell label="Manifest" value={d.manifest} />
        <PrintCell label="Point of Origin" value={d.pointOfOrigin} />
        <PrintCell label="Departure Time" value={d.departureTime} />
        <PrintCell label="Arrival Time" value={d.arrivalTime} />
        <PrintCell label="Completion Time" value={d.completionTime} />
        <PrintCell label="Time Prepared" value={d.timePrepared} />
      </PrintSection>

      <PrintSection n={5} title="Final report & outcome">
        <PrintCell label="Persons Affected" value={d.affected} />
        <PrintCell label="Injured" value={d.injured} />
        <PrintCell label="Rescued" value={d.rescued} />
        <PrintCell label="Evacuated" value={d.evacuated} />
        <PrintCell label="Final Outcome" value="RESOLVED" span={4} />
      </PrintSection>

      <section
        className={`frp-section frp-photos ${
          d.photoUrls.length > 0 ? 'has-photos' : 'no-photos'
        }`}
      >
        <h5 className="frp-head">6. Incident photos</h5>
        {d.photoUrls.length > 0 ? (
          <div
            className="frp-photo-box"
            style={{
              gridTemplateColumns: `repeat(${
                d.photoUrls.length === 1 ? 1 : d.photoUrls.length > 4 ? 3 : 2
              }, minmax(0, 1fr))`,
            }}
          >
            {d.photoUrls.map((url, i) => (
              <figure className="frp-photo-item" key={url}>
                <img src={url} alt={`Incident photo ${i + 1}`} />
                <figcaption>
                  INCIDENT EVIDENCE
                  {d.photoUrls.length > 1 ? ` ${i + 1}` : ''}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="frp-photo-box empty">
            <span>No photos attached.</span>
          </div>
        )}
      </section>

      <PrintSection n={7} title="Submitted by" cols={3}>
        <PrintCell label="Responder Name" value={d.submittedBy} />
        <div className="frp-cell">
          <span className="frp-label">Signature</span>
          <span className="frp-sign" />
        </div>
        <PrintCell label="Date & Time Submitted" value={d.submittedAt} />
      </PrintSection>

      <footer className="frp-footer">
        <span>NAGA READY · CDRRMO RESPONSE DOCUMENT</span>
        <span>CONFIDENTIAL OPERATIONAL RECORD</span>
      </footer>
    </div>
  );
};

// ============================================================
// Patient Assessment — print layout (mirrors the paper
// "CONFIDENTIAL Workplace Patient Report" form)
// ============================================================
const PCell: React.FC<{
  label: string;
  value?: string;
  flex?: number;
  tall?: boolean;
}> = ({ label, value, flex = 1, tall }) => (
  <div className={`fpp-c ${tall ? 'tall' : ''}`} style={{ flex }}>
    <span className="fpp-l">{label}</span>
    <span className="fpp-v">{value && value.trim() ? value : ''}</span>
  </div>
);

const PBox: React.FC<{ checked: boolean; label: string }> = ({
  checked,
  label,
}) => (
  <span className="fpp-chk">
    <span className="fpp-bx">{checked ? '✓' : ''}</span>
    {label}
  </span>
);

const BodyFigure: React.FC<{ back?: boolean }> = ({ back }) => (
  <svg
    viewBox="0 0 60 130"
    width="46"
    height="100"
    fill="none"
    stroke="#000"
    strokeWidth="1.2"
    strokeLinejoin="round"
  >
    <circle cx="30" cy="9" r="7" />
    <path d="M26 16 L26 20 L14 24 L9 58 L15 60 L19 38 L20 70 L20 124 L28 124 L30 80 L32 124 L40 124 L40 70 L41 38 L45 60 L51 58 L46 24 L34 20 L34 16" />
    {back && <line x1="30" y1="20" x2="30" y2="72" />}
  </svg>
);

const PatientPrintReport: React.FC<{ p: PatientDetails }> = ({ p }) => {
  const historyOn = (o: string) => p.history.some((h) => sameText(h, o));
  const injuryOn = (o: string) => p.injuries.some((h) => sameText(h, o));

  // Always show at least 4 vital-sign rows, like the paper form
  const vitalRows: PatientVital[] = [
    ...p.vitals,
    ...Array.from({ length: Math.max(0, 4 - p.vitals.length) }, () => ({
      time: '',
      breathing: '',
      pulse: '',
      consciousLevel: '',
      observations: '',
    })),
  ];

  const refusedText = [p.refused, p.refusedWitness].filter(Boolean).join(' — ');

  return (
    <div className="fpp-doc">
      {/* Header */}
      <div className="fpp-header">
        <div className="fpp-header-left">
          <div className="fpp-org">NAGA READY | CDRRMO</div>
          <div className="fpp-label-tag">PATIENT REPORT</div>
        </div>
        <div className="fpp-header-center">
          <div className="fpp-conf">CONFIDENTIAL</div>
          <div className="fpp-ttl">Workplace Patient Report</div>
          <div className="fpp-hot">
            Hotline # 489-4155 &nbsp;&nbsp; Cellphone # 09163614638 / 09084137220
          </div>
        </div>
        <div className="fpp-header-right">
          <span className="fpp-l">Report ID</span>
          <span className="fpp-v">{p.reportId}</span>
        </div>
      </div>

      <div className="fpp-form">
        <div className="fpp-row">
          <PCell label="Date" value={p.date} flex={1.2} />
          <PCell label="Workplace / Location" value={p.location} flex={3} />
          <PCell label="Time In" value={p.timeIn} flex={1} />
        </div>

        <div className="fpp-row">
          <PCell label="Patient's Family Name" value={p.familyName} flex={3} />
          <PCell label="Given Name" value={p.givenName} flex={3} />
          <PCell label="Sex" value={p.sex} flex={1} />
          <PCell label="DOB" value={p.dob} flex={1.4} />
        </div>

        <div className="fpp-row">
          <PCell label="Patient's Address" value={p.address} flex={5} />
          <PCell label="Age" value={p.age} flex={0.8} />
          <PCell label="Telephone" value={p.telephone} flex={2} />
        </div>

        <div className="fpp-row">
          <PCell label="Allergies?" value={p.allergies} flex={2} />
          <PCell label="Medications?" value={p.medications} flex={3} />
        </div>

        <div className="fpp-row">
          <PCell
            label="What happened? How, where and when?"
            value={p.whatHappened}
            tall
          />
        </div>

        <div className="fpp-row">
          <PCell label="Witness Family Name" value={p.witFamily} flex={3} />
          <PCell label="Given Names" value={p.witGiven} flex={3} />
          <PCell label="Telephone" value={p.witPhone} flex={2} />
        </div>

        {/* Past medical history */}
        <div className="fpp-row fpp-hist">
          <div className="fpp-hist-label">Past Medical History</div>
          <div className="fpp-hist-grid">
            {MEDICAL_HISTORY.map((o) => (
              <PBox
                key={o}
                checked={historyOn(o)}
                label={
                  o === 'Medi Alert' && p.mediAlert
                    ? `Medi Alert – What: ${p.mediAlert}`
                    : o === 'Other' && p.historyOther
                    ? `Other: ${p.historyOther}`
                    : o
                }
              />
            ))}
          </div>
        </div>

        {/* Vital signs */}
        <table className="fpp-vitals">
          <thead>
            <tr>
              <th style={{ width: '14%' }}>Time</th>
              <th style={{ width: '14%' }}>Breathing</th>
              <th style={{ width: '12%' }}>Pulse</th>
              <th style={{ width: '20%' }}>
                Conscious level
                <small>Alert · Voice · Pain · Unconscious</small>
              </th>
              <th>Other Observations</th>
            </tr>
          </thead>
          <tbody>
            {vitalRows.map((v, i) => (
              <tr key={i}>
                <td>{v.time}</td>
                <td>{v.breathing}</td>
                <td>{v.pulse}</td>
                <td>{v.consciousLevel}</td>
                <td>{v.observations}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Injury assessment + treatment */}
        <div className="fpp-injury">
          <div className="fpp-inj-list">
            {INJURY_TYPES.map(([name, code]) => (
              <div className="fpp-inj-item" key={name}>
                <span className="fpp-bx sm">{injuryOn(name) ? '✓' : ''}</span>
                <b>{code}</b> {name.toLowerCase()}
              </div>
            ))}
          </div>
          <div className="fpp-inj-figs">
            <div className="fpp-figs">
              <BodyFigure />
              <BodyFigure back />
            </div>
            {p.injuryLocations.some((l) => l.bodyPart || l.bodySide) && (
              <div className="fpp-inj-locs">
                {p.injuryLocations
                  .filter((l) => l.bodyPart || l.bodySide)
                  .map((l, i) => (
                    <div key={i}>
                      {[l.bodySide, l.bodyPart].filter(Boolean).join(' – ')}
                      {l.details ? `: ${l.details}` : ''}
                    </div>
                  ))}
              </div>
            )}
          </div>
          <div className="fpp-treat">
            <span className="fpp-l">Treatment</span>
            <div className="fpp-treat-text">{p.treatment}</div>
          </div>
        </div>

        <div className="fpp-row">
          <PCell label="Refused Treatment: witness & signature" value={refusedText} />
        </div>

        <div className="fpp-row fpp-dis">
          <span className="fpp-l big">Discharged How?</span>
          {DISCHARGE_OPTIONS.map((o) => (
            <PBox
              key={o}
              checked={sameText(p.discharge, o)}
              label={o === 'Other' && p.dischargeOther ? `Other: ${p.dischargeOther}` : o}
            />
          ))}
        </div>

        <div className="fpp-row">
          <PCell label="First Aider Name & Signature" value={p.firstAider} flex={3} />
          <PCell label="Patient Signature" flex={3} />
          <PCell label="Time Out" value={p.timeOut} flex={1.4} />
        </div>

        <div className="fpp-row">
          <PCell label="DR. or RN." value={p.drRn} />
        </div>
      </div>

      <footer className="fpp-footer">
        <span>
          {p.reportId} · Submitted {p.submittedAt}
        </span>
        <span>NAGA READY · CDRRMO — CONFIDENTIAL PATIENT RECORD</span>
      </footer>
    </div>
  );
};

const FinalReports: React.FC<FinalReportsProps> = () => {
  const [firestoreCases, setFirestoreCases] = useState<ReportCase[]>([]);
  const [patientCases, setPatientCases] = useState<ReportCase[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [patientLoading, setPatientLoading] = useState<boolean>(true);
  const [view, setView] = useState<'list' | 'detail'>('list');

  // Filter states
  const [, setDateFilterType] = useState<string>('all');
  const [singleDate, setSingleDate] = useState<string>('');
  const [showCustomPicker, setShowCustomPicker] = useState<boolean>(false);
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [reportTypeFilter, setReportTypeFilter] = useState<string>(''); // NEW
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Pagination
  const [page, setPage] = useState<number>(1);

  useEffect(() => {
    let unsubscribe = () => {};
    try {
      const q = query(
        collection(db, 'final_reports'),
        orderBy('submittedAt', 'desc')
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const loaded: ReportCase[] = snapshot.docs.map((doc) => {
            // 'estimate' fills in a just-written serverTimestamp() right away,
            // so a brand-new report shows its time instead of a blank.
            const d: any = doc.data({ serverTimestamps: 'estimate' });

            const str = (v: any) =>
              v === undefined || v === null ? '' : String(v);

            const num = (v: any) => {
              const n = Number(v);
              return isNaN(n) ? 0 : n;
            };

            const injured = num(d.injured);
            const fatalities = num(d.fatalities);
            const personsAffected = num(d.personsAffected || d.affected);
            const rescued = num(d.rescued);
            const evacuated = num(d.evacuated);

            // Single source of truth: the real Firestore submission timestamp.
            // No `new Date()` fallback, so the time never changes on refresh.
            const submittedDate: Date | null =
              toDateSafe(d.submittedAt) ||
              toDateSafe(d.createdAt) ||
              toDateSafe(d.submittedDateTime);

            const casualtyText =
              injured === 0 &&
              fatalities === 0 &&
              personsAffected === 0 &&
              rescued === 0 &&
              evacuated === 0
                ? 'No casualties reported'
                : `${personsAffected} affected, ${injured} injured` +
                  (rescued > 0 ? `, ${rescued} rescued` : '') +
                  (evacuated > 0 ? `, ${evacuated} evacuated` : '');

            const numericId =
              Number(String(d.incidentId || '').replace(/\D/g, '')) || 0;

            const details: ReportDetails = {
              // Filled in below once the unique report ID is generated
              reportId: '',

              incidentEvent: str(
                d.incidentEvent ||
                  d.incidentName ||
                  d.title ||
                  d.incidentType
              ),
              incidentReportId: str(
                d.incidentReportId || d.incidentId || d.reportId
              ),
              incidentType: str(
                d.incidentCategory || d.incidentType || d.incidentName
              ),
              incidentDate: str(d.incidentDate || fmtDate(submittedDate)),
              incidentLocation: str(d.location || d.incidentLocation),
              // True when the final report came from a LoRa device
              isLoRa:
                d.isLoRa === true ||
                [d.source, d.reportedBy, d.reporterName].some((v) =>
                  String(v ?? '').toLowerCase().includes('lora')
                ),

              responderName: str(
                d.responderName || d.teamLeader || d.responder || 'Responder'
              ),
              agency: str(
                d.agency ||
                  d.agencyOffice ||
                  d.agencyName ||
                  'Naga City CDRRMO'
              ),
              personnelCount: str(
                d.personnelCount ??
                  d.numberOfPersonnel ??
                  d.numPersonnel ??
                  d.personnel
              ),
              contactDetails: str(
                d.contactNumber || d.contactDetails || d.contact
              ),

              checkInLocation: str(d.checkInLocation || d.checkIn || 'Base'),
              checkInOther: str(d.checkInOther),

              ciResource: str(
                d.resourceKind ||
                  d.unitResourceType ||
                  d.resource ||
                  'Single'
              ),
              ciType: str(
                d.resourceType ||
                  d.unitResourceType ||
                  d.ciType ||
                  'Rescue Team'
              ),
              ciUnit: str(
                d.unitName || d.vehicleUnit || d.ciUnit || 'Rescue 01'
              ),
              ciLeader: str(d.teamLeader || d.responderName || d.ciLeader),
              ciContact: str(
                d.contactNumber || d.contactDetails || d.ciContact
              ),
              ciRemarks: str(d.checkInRemarks || d.ciRemarks || 'N/A'),

              vehOperator: str(
                d.vehicleOperator || d.responderName || d.teamLeader
              ),
              vehKind: str(
                d.vehicleKind || d.unitResourceType || 'Rescue Vehicle'
              ),
              vehType: str(d.vehicleType || d.vehicleUnit || 'SUV'),
              vehPlate: str(d.plateNumber || d.vehPlate || 'N/A'),
              vehFuel: str(d.fuelType || d.vehFuel || 'Diesel'),
              vehCapability: str(
                d.vehicleCapability ||
                  d.capabilities ||
                  'Rescue / First Aid'
              ),

              male: str(
                d.maleCount ??
                  d.male ??
                  (String(d.gender || '').toLowerCase() === 'male'
                    ? d.numberOfPersonnel ?? d.personnelCount ?? '1'
                    : '')
              ),
              female: str(
                d.femaleCount ??
                  d.female ??
                  (String(d.gender || '').toLowerCase() === 'female'
                    ? d.numberOfPersonnel ?? d.personnelCount ?? '1'
                    : '')
              ),
              ageRange: str(d.ageRange || '20–45'),
              weightRange: str(d.weightRange || '60–80 kg'),

              capabilities: Array.isArray(d.capabilities)
                ? d.capabilities.join(', ')
                : str(
                    d.capabilities ||
                      d.specialization ||
                      'Search and Rescue, First Aid, Emergency Response'
                  ),

              assignment: str(
                d.incidentAssignment ||
                  d.assignment ||
                  d.incidentName ||
                  'Rescue Operation'
              ),
              manifest: str(d.manifest || 'Yes'),
              pointOfOrigin: str(
                d.pointOfOrigin || d.agency || 'Naga City'
              ),
              departure: str(
                d.departureTime || d.dispatchTime || d.departure || '—'
              ),
              departureTime: str(
                d.departureTime || d.dispatchTime || d.acceptedAtTime || ''
              ),
              arrivalTime: str(d.arrivalTime || d.arrivedAtTime || ''),
              completionTime: str(d.completionTime || d.resolvedTime || ''),

              qualifications: str(
                d.qualifications ||
                  d.situationAssessment ||
                  d.additionalNotes ||
                  ''
              ),
              // Time the report was prepared = real submission time (Philippine time)
              timePrepared: str(d.timePrepared || fmtTime(submittedDate)),

              actionsTaken: str(d.actionsTaken || d.actions || '—'),
              assessment: str(
                d.assessment ||
                  d.situationAssessment ||
                  d.description ||
                  '—'
              ),
              affected: str(d.affected || d.personsAffected || '0'),
              injured: str(d.injured || '0'),
              rescued: str(d.rescued || '0'),
              evacuated: str(d.evacuated || '0'),
              assistance: str(
                d.assistance ||
                  (d.otherAgenciesInvolved
                    ? d.coordinationDetails || 'Yes'
                    : d.coordinationDetails || 'N/A')
              ),

              outcome: str(
                d.incidentOutcome || d.finalOutcome || 'Transferred'
              ),
              outcomeRemarks: str(
                d.outcomeRemarks ||
                  d.remarks ||
                  d.additionalNotes ||
                  ''
              ),

              submittedBy: str(
                d.responderName || d.teamLeader || 'Responder'
              ),
              // Always the real submission date & time
              submittedAt: fmtDateTime(submittedDate),

              // Photos the responder attached in the mobile app
              photoUrls: Array.isArray(d.photoUrls)
                ? d.photoUrls.filter(Boolean).map(String)
                : d.photoUrl
                ? [String(d.photoUrl)]
                : [],
            };

            return {
              // Temporarily the raw Firestore doc id; replaced by the
              // formatted report ID in the pass below.
              id: doc.id,
              originalId: numericId,
              reportType: 'Final Incident Report' as ReportTypeName,
              type: d.incidentType || d.incidentName || 'Unknown Incident',
              location:
                d.location || d.incidentLocation || 'Unknown location',
              reportedBy:
                d.reportedBy || d.reporterName || 'System record',
              responder:
                d.responderName || d.teamLeader || 'Unassigned',
              datetime: fmtDateTime(submittedDate),
              rawDate: submittedDate ?? new Date(0),
              status: 'ready' as const,
              dispatch: d.dispatchTime || d.departureTime || '—',
              arrival: d.arrivalTime || '—',
              resolution: d.completionTime || d.resolvedTime || '—',
              description:
                d.description ||
                d.situationAssessment ||
                'No description provided.',
              actions: d.actionsTaken || '—',
              resources: d.unitName || d.vehicleUnit || '—',
              casualties: casualtyText,
              evidence: Array.isArray(d.evidencePhotos)
                ? d.evidencePhotos.length
                : 0,
              remarks: d.remarks || d.additionalNotes || '',
              details,
              patient: null,
            };
          });

          // Give every report a unique, readable ID: FR-YYYYMMDD-XXXXXX
          // (date in Philippine time + first characters of the Firestore doc id).
          // If two IDs ever collide, more characters of the doc id are used.
          const seen = new Set<string>();
          const finalCases = loaded
            .sort((a, b) => b.rawDate.getTime() - a.rawDate.getTime()) // newest first
            .map((c) => {
              const ymd = toPHYMD(c.rawDate).replace(/-/g, '');
              let len = 6;
              let rid = '';
              do {
                rid = `FR-${ymd}-${c.id.slice(0, len).toUpperCase()}`;
                len++;
              } while (seen.has(rid) && len <= c.id.length);
              seen.add(rid);
              return {
                ...c,
                id: rid,
                details: c.details
                  ? { ...c.details, reportId: rid }
                  : c.details,
              };
            });

          setFirestoreCases(finalCases);
          setIsLoading(false);
        },
        (err) => {
          console.error('Failed to load final_reports:', err);
          setIsLoading(false);
        }
      );
    } catch (e) {
      console.error('Error setting up final_reports listener:', e);
      setIsLoading(false);
    }

    return () => unsubscribe();
  }, []);

  // Patient Assessments submitted from the responder mobile app
  useEffect(() => {
    let unsubscribe = () => {};
    try {
      const q = query(
        collection(db, 'patient_assessments'),
        orderBy('submittedAt', 'desc')
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const str = (v: any) =>
            v === undefined || v === null ? '' : String(v);
          const arr = (v: any): any[] => (Array.isArray(v) ? v : []);

          const loaded: ReportCase[] = snapshot.docs.map((doc) => {
            const d: any = doc.data({ serverTimestamps: 'estimate' });

            const submittedDate: Date | null =
              toDateSafe(d.submittedAt) || toDateSafe(d.createdAt);

            const info = d.incidentInfo || {};
            const pat = d.patient || {};
            const med = d.medical || {};
            const wit = d.witness || {};
            const hist = d.pastMedicalHistory || {};
            const inj = d.injuryAssessment || {};
            const refused = d.refusedTreatment || {};
            const dis = d.discharge || {};
            const pers = d.personnel || {};

            const patient: PatientDetails = {
              reportId: '',
              incidentId: str(d.incidentId || doc.id),
              date: str(info.date) || fmtDate(submittedDate),
              location: str(info.location),
              timeIn: str(info.timeIn),
              familyName: str(pat.familyName),
              givenName: str(pat.givenName),
              sex: str(pat.sex),
              dob: str(pat.dob),
              age: str(pat.age),
              address: str(pat.address),
              telephone: str(pat.telephone),
              allergies: str(med.allergies),
              medications: str(med.medications),
              whatHappened: str(med.whatHappened),
              witFamily: str(wit.familyName),
              witGiven: str(wit.givenNames),
              witPhone: str(wit.telephone),
              history: arr(hist.conditions).map(String),
              mediAlert: str(hist.mediAlert),
              historyOther: str(hist.other),
              vitals: arr(d.vitalSigns).map((v: any) => ({
                time: str(v?.time),
                breathing: str(v?.breathing),
                pulse: str(v?.pulse),
                consciousLevel: str(v?.consciousLevel),
                observations: str(v?.observations),
              })),
              injuries: arr(inj.classifications).map(String),
              injuryLocations: arr(inj.locations).map((l: any) => ({
                bodySide: str(l?.bodySide),
                bodyPart: str(l?.bodyPart),
                details: str(l?.details),
              })),
              treatment: str(d.treatment),
              refused: str(refused.refused),
              refusedWitness: str(refused.witness),
              discharge: str(dis.method),
              dischargeOther: str(dis.other),
              firstAider: str(pers.firstAiderName),
              timeOut: str(pers.timeOut),
              drRn: str(pers.drOrRn),
              submittedAt: fmtDateTime(submittedDate),
            };

            const patientName = [pat.givenName, pat.familyName]
              .filter(Boolean)
              .join(' ');

            return {
              id: doc.id,
              originalId:
                Number(String(d.incidentId || '').replace(/\D/g, '')) || 0,
              reportType: 'Patient Assessment' as ReportTypeName,
              type: 'Medical',
              location: patient.location || 'Unknown location',
              reportedBy: 'Responder',
              responder: patient.firstAider || 'Unassigned',
              datetime: fmtDateTime(submittedDate),
              rawDate: submittedDate ?? new Date(0),
              status: 'ready' as const,
              dispatch: '—',
              arrival: '—',
              resolution: '—',
              description: patient.whatHappened || 'No description provided.',
              actions: patient.treatment || '—',
              resources: '—',
              casualties: patientName || '—',
              evidence: 0,
              remarks: '',
              details: null,
              patient,
            };
          });

          // Unique, readable ID: PA-YYYYMMDD-XXXXXX
          const seen = new Set<string>();
          const result = loaded
            .sort((a, b) => b.rawDate.getTime() - a.rawDate.getTime())
            .map((c) => {
              const ymd = toPHYMD(c.rawDate).replace(/-/g, '');
              let len = 6;
              let rid = '';
              do {
                rid = `PA-${ymd}-${c.id.slice(0, len).toUpperCase()}`;
                len++;
              } while (seen.has(rid) && len <= c.id.length);
              seen.add(rid);
              return {
                ...c,
                id: rid,
                patient: c.patient ? { ...c.patient, reportId: rid } : c.patient,
              };
            });

          setPatientCases(result);
          setPatientLoading(false);
        },
        (err) => {
          console.error('Failed to load patient_assessments:', err);
          setPatientLoading(false);
        }
      );
    } catch (e) {
      console.error('Error setting up patient_assessments listener:', e);
      setPatientLoading(false);
    }

    return () => unsubscribe();
  }, []);

  const loading = isLoading || patientLoading;

  const mappedIncidents: ReportCase[] = useMemo(
    () =>
      [...firestoreCases, ...patientCases].sort(
        (a, b) => b.rawDate.getTime() - a.rawDate.getTime()
      ),
    [firestoreCases, patientCases]
  );

  const [selectedId, setSelectedId] = useState<string>(
    mappedIncidents[0]?.id || ''
  );

  useEffect(() => {
    if (!mappedIncidents.find((c) => c.id === selectedId)) {
      setSelectedId(mappedIncidents[0]?.id || '');
    }
  }, [mappedIncidents, selectedId]);

  const selectedIncident = useMemo(
    () => mappedIncidents.find((i) => i.id === selectedId),
    [mappedIncidents, selectedId]
  );

  // Handle preset date filtering logic
  const handleDateTypeChange = (type: string) => {
    setDateFilterType(type);
    const now = new Date();

    if (type === 'all') {
      setSingleDate('');
    } else if (type === 'today') {
      setSingleDate(toPHYMD(now));
    } else if (type === 'week') {
      const firstDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - now.getDay()
      );
      setSingleDate(`${toYMD(firstDay)} to ${toYMD(now)}`);
    } else if (type === 'month') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setSingleDate(`${toYMD(firstDay)} to ${toYMD(lastDay)}`);
    } else if (type === 'calendar') {
      setShowCustomPicker(true);
    }
  };

  const filteredIncidents = useMemo(() => {
    const term = searchTerm.trim();
    return mappedIncidents.filter((i) => {
      // Matches the report ID (case, dashes and "FR" prefix are forgiving),
      // and still matches type / location / responder text.
      const matchesTerm =
        !term ||
        normId(i.id).includes(normId(term)) ||
        [i.type, i.location, i.responder]
          .join(' ')
          .toLowerCase()
          .includes(term.toLowerCase());

      // Incident type dropdown
      const matchesCategory = matchesTypeFilter(i.type, typeFilter);

      // Report type dropdown (NEW)
      const matchesReportType =
        !reportTypeFilter || i.reportType === reportTypeFilter;

      let matchesDate = true;
      if (singleDate) {
        const incDateStr = toPHYMD(i.rawDate);

        if (singleDate.length === 10) {
          // Single day strict match
          matchesDate = incDateStr === singleDate;
        } else if (singleDate.includes(' to ')) {
          // Range match
          const [start, end] = singleDate.split(' to ');
          matchesDate = incDateStr >= start && incDateStr <= end;
        }
      }

      return matchesTerm && matchesCategory && matchesReportType && matchesDate;
    });
  }, [mappedIncidents, searchTerm, typeFilter, reportTypeFilter, singleDate]);

  // --- Pagination (10 per page) ---
  const totalPages = Math.max(
    1,
    Math.ceil(filteredIncidents.length / PAGE_SIZE)
  );
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pagedIncidents = filteredIncidents.slice(
    pageStart,
    pageStart + PAGE_SIZE
  );

  // Return to page 1 whenever a filter changes
  useEffect(() => {
    setPage(1);
  }, [searchTerm, typeFilter, reportTypeFilter, singleDate]);

  const handleSelectIncident = (id: string) => {
    setSelectedId(id);
    setView('detail');
  };

  const handleBackToList = () => {
    setView('list');
  };

  const handlePrint = () => window.print();

  // ============ LIST VIEW ============
  if (view === 'list') {
    return (
      <div className="fr-page">
        {/* Top bar: title + 2 filter dropdowns + search + date, all on one line */}
        <div className="fr-topbar">
          <div className="fr-topbar-title-group">
            <div className="fr-topbar-title-row">
              <h1 className="fr-title-main">Final Reports</h1>
              <span className="fr-count">{filteredIncidents.length}</span>
            </div>
          </div>

          <div className="fr-toolbar">
            {/* Incident type filter */}
            <select
              className="fr-select"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by incident type"
            >
              <option value="">All Incident Type</option>
              {TYPE_FILTER_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>

            {/* Report type filter (NEW) */}
            <select
              className="fr-select"
              value={reportTypeFilter}
              onChange={(e) => setReportTypeFilter(e.target.value)}
              aria-label="Filter by report type"
            >
              <option value="">All Reports Type</option>
              {REPORT_TYPE_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>

            <div className="fr-search">
              {Icons.search}
              <input
                placeholder="Search by report ID…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>

            {/* Calendar date pill + popover */}
            <div className="fr-date-wrap">
              <div
                className="fr-date-pill"
                onClick={() => setShowCustomPicker((v) => !v)}
              >
                <span className="fr-date-icon">{Icons.calendar}</span>
                <span className="fr-date-text">
                  {singleDate && singleDate.length === 10
                    ? new Date(singleDate + 'T00:00:00').toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })
                    : singleDate || 'Select a date'}
                </span>
                {singleDate && (
                  <button
                    type="button"
                    className="fr-date-clear"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDateTypeChange('all');
                      setShowCustomPicker(false);
                    }}
                    title="Clear date"
                  >
                    ✕
                  </button>
                )}
              </div>

              {showCustomPicker && (
                <CalendarPopover
                  value={singleDate}
                  onSelect={(ymd) => {
                    setSingleDate(ymd);
                    setDateFilterType('calendar');
                    setShowCustomPicker(false);
                  }}
                  onClear={() => {
                    handleDateTypeChange('all');
                    setShowCustomPicker(false);
                  }}
                  onClose={() => setShowCustomPicker(false)}
                />
              )}
            </div>
          </div>
        </div>

        {/* Full-width table */}
        <div className="fr-list-pane-full">
          <div
            className="fr-list-items-full"
            role="table"
            aria-label="Final reports"
          >
            <div className="fr-table-head" role="row">
              <span role="columnheader">Report ID</span>
              <span role="columnheader">Report Type</span>
              <span role="columnheader">Incident</span>
              <span role="columnheader">Location</span>
              <span role="columnheader" className="hide-md">Responder</span>
              <span role="columnheader" className="hide-md">Submitted</span>
              <span role="columnheader">Status</span>
              <span />
            </div>

            {loading && (
              <div className="fr-empty-msg">Loading reports…</div>
            )}

            {!loading &&
              pagedIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className={`fr-row ${typeClass(inc.type)}`}
                  role="row"
                  tabIndex={0}
                  onClick={() => handleSelectIncident(inc.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectIncident(inc.id);
                    }
                  }}
                >
                  <div className="fr-c fr-c-id" role="cell">
                    <span className={`fr-dot status-${inc.status}`} />
                    <span className="fr-li-id" title={inc.id}>
                      {inc.id}
                    </span>
                  </div>

                  <div className="fr-c" role="cell">
                    <span
                      className={`fr-rt-badge ${
                        inc.reportType === 'Patient Assessment' ? 'patient' : 'final'
                      }`}
                      title={inc.reportType}
                    >
                      {inc.reportType}
                    </span>
                  </div>

                  <div className="fr-c" role="cell">
                    <span className={`fr-type-badge ${typeClass(inc.type)}`}>
                      {inc.type}
                    </span>
                  </div>

                  <div
                    className="fr-c fr-c-loc"
                    role="cell"
                    title={inc.location}
                  >
                    {inc.location}
                  </div>

                  <div className="fr-c fr-c-resp hide-md" role="cell">
                    <span className="fr-avatar">{initials(inc.responder)}</span>
                    <span className="fr-resp-name">{inc.responder}</span>
                  </div>

                  <div className="fr-c fr-c-date hide-md" role="cell">
                    {inc.datetime}
                  </div>

                  <div className="fr-c" role="cell">
                    <span className={`fr-li-status ${inc.status}`}>
                      {STATUS_LABEL[inc.status]}
                    </span>
                  </div>

                  <div className="fr-c fr-c-go" role="cell">
                    {Icons.chevron}
                  </div>
                </div>
              ))}

            {!loading && filteredIncidents.length === 0 && (
              <div className="fr-empty-msg">
                No final reports found for the selected criteria.
              </div>
            )}
          </div>

          {/* Pagination */}
          <div className="fr-pager">
            <span className="fr-pager-info">
              {filteredIncidents.length === 0
                ? 'No reports'
                : `Showing ${pageStart + 1}–${Math.min(
                    pageStart + PAGE_SIZE,
                    filteredIncidents.length
                  )} of ${filteredIncidents.length}`}
            </span>
            <div className="fr-pager-nav">
              <button
                type="button"
                className="fr-btn fr-btn-secondary"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>
              <span className="fr-pager-page">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                className="fr-btn fr-btn-secondary"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============ DETAIL VIEW ============
  const isPatientReport = selectedIncident?.reportType === 'Patient Assessment';

  return (
    <div className="fr-page">
      <div className="fr-topbar">
        <button className="fr-back-btn" onClick={handleBackToList}>
          {Icons.back} Back
        </button>
        <h1 className="fr-title">
          {isPatientReport ? 'Patient Assessment Report' : 'Responder Final Report'}
        </h1>
        <div className="fr-topbar-actions">
          <button className="fr-btn fr-btn-secondary" onClick={handlePrint}>
            {Icons.download} Download report
          </button>
          <button className="fr-btn fr-btn-secondary" onClick={handlePrint}>
            {Icons.print} Print report
          </button>
        </div>
      </div>

      {selectedIncident ? (
        <div className="fr-report-full">
          {isPatientReport && selectedIncident.patient ? (
            <>
              {/* On-screen form */}
              <PatientReportForm p={selectedIncident.patient} />
              {/* Print / PDF layout (hidden on screen) */}
              <PatientPrintReport p={selectedIncident.patient} />
            </>
          ) : (
            selectedIncident.details && (
              <>
                {/* On-screen form */}
                <ResponderFinalReportForm d={selectedIncident.details} />
                {/* Print / PDF layout (hidden on screen) */}
                <PrintReport d={selectedIncident.details} />
              </>
            )
          )}
        </div>
      ) : (
        <div style={{ padding: 40, color: 'var(--ink-soft)' }}>
          {loading ? 'Loading reports…' : 'No final reports submitted yet.'}
        </div>
      )}
    </div>
  );
};

export default FinalReports;