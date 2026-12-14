import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getFirestore, collection, addDoc, getDocs, onSnapshot, updateDoc, doc, query, orderBy,
  writeBatch, serverTimestamp, Firestore, getDoc, Timestamp,
} from 'firebase/firestore';
import '../css/CreateTeam.css';

const TEAM_TYPES = ['Rescue', 'Medical', 'Fire', 'Flood', 'Evacuation', 'Logistics', 'Communications'];

interface Responder { id: string; name: string; role: string; phone: string; email: string; }
interface Team {
  id: string; name: string; type: string; status: 'active' | 'inactive' | 'expired' | 'archived';
  leaderId: string; leaderName: string; memberIds: string[];
  members: { id: string; name: string; role: string; contact: string }[];
  created: string; createdMs: number; expiresMs: number; // 0 = unknown
}

const fmtDate = (v: any): string => {
  const d = new Date(v);
  return isNaN(d.getTime()) ? 'N/A' : d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
};
const TEAM_LIFETIME_MS = 24 * 60 * 60 * 1000;
const isArchived = (t: Team) => t.status === 'expired' || t.status === 'archived';
// Reads a Firestore Timestamp or an ISO string
const toMs = (v: any): number => (v?.toMillis ? v.toMillis() : Date.parse(v) || 0);
const fmtDateTime = (ms: number) => (ms
  ? new Date(ms).toLocaleString('en-US', { month: 'short', day: '2-digit', hour: 'numeric', minute: '2-digit' })
  : 'N/A');
const fmtLeft = (ms: number) => {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  return `${Math.floor(mins / 60)}h ${mins % 60}m left`;
};
const initials = (n: string) => (n.trim().split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase() || '??');

// EOC (operations center) accounts are dashboard users, not field responders.
// Matches "EOC", "eoc_admin", "EOC Staff", etc. on any of the usual account-type fields.
const isEoc = (x: any): boolean =>
  x.isEoc === true ||
  [x.role, x.userType, x.accountType, x.type]
    .some((v) => typeof v === 'string' && v.trim().toLowerCase().replace(/[\s_-]/g, '').includes('eoc'));

// Writes one message per assigned responder into `responder_messages`,
// which the Responder App's Message Box already listens to.
const sendTeamAssignmentMessages = async (
  db: Firestore,
  team: {
    teamId: string; teamName: string; teamType: string; leaderId: string; leaderName: string;
    members: { id: string; name: string }[]; // not including the leader
  },
) => {
  const { teamId, teamName, teamType, leaderId, leaderName, members } = team;
  // The numbered list shows the leader first, then the other members
  const memberList = [leaderName, ...members.map((m) => m.name)]
    .map((n, i) => `   ${i + 1}. ${n}`)
    .join('\n');
  const batch = writeBatch(db);

  const details = (leaderLabel: string) =>
    `• Team Type: ${teamType}\n• Team Leader: ${leaderLabel}\n• Team Members:\n${memberList}`;

  const send = (userId: string, subject: string, message: string) => {
    batch.set(doc(collection(db, 'responder_messages')), {
      userId, teamId, from: 'Admin', subject, message,
      priority: 'normal', read: false,
      createdAt: serverTimestamp(), // the app expects a Firestore Timestamp
    });
  };

  send(
    leaderId,
    "You've Been Assigned as Team Leader!",
    `You are now the leader of the ${teamName}.\n\n${details(`${leaderName} (You)`)}`,
  );

  members.forEach((m) => send(
    m.id,
    "You've Been Assigned to a Team!",
    `You have been assigned to the ${teamName}.\n\n${details(leaderName)}`,
  ));

  await batch.commit();
};

const CreateTeam: React.FC = () => {
  const [savedTeams, setTeams] = useState<Team[]>([]);
  const [now, setNow] = useState(Date.now());
  const [responders, setResponders] = useState<Responder[]>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived'>('active');
  const [menuId, setMenuId] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null); // null = creating, otherwise editing this team
  const [teamName, setTeamName] = useState('');
  const [teamType, setTeamType] = useState('');
  const [leaderId, setLeaderId] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Team message modal
  const [msgTeam, setMsgTeam] = useState<Team | null>(null);
  const [msgText, setMsgText] = useState('');
  const [msgSending, setMsgSending] = useState(false);
  const [msgError, setMsgError] = useState('');

  const isEditing = editingId !== null;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  // A team past its 24 hours counts as expired right away, even before the server job saves it
  const teams = useMemo<Team[]>(() => savedTeams.map((t) => (
    !isArchived(t) && t.expiresMs && t.expiresMs <= now ? { ...t, status: 'expired' } : t
  )), [savedTeams, now]);
  const currentTeams = useMemo(() => teams.filter((t) => !isArchived(t)), [teams]);

  // Suggestions for the team type box and the filter: the built-in types plus any custom
  // types people have already typed for existing teams
  const typeOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    [...TEAM_TYPES, ...teams.map((t) => t.type)].forEach((v) => {
      const key = v.trim().toLowerCase();
      if (!key || v === 'N/A' || seen.has(key)) return;
      seen.add(key);
      list.push(v.trim());
    });
    return list;
  }, [teams]);

  // Saves 'expired' to the database for teams past 24 hours, including ones
  // that ran out while this page was closed
  const savedExpiry = useRef(new Set<string>()); // one attempt per team per visit
  useEffect(() => {
    savedTeams.forEach((t) => {
      if (isArchived(t) || !t.expiresMs || t.expiresMs > now || savedExpiry.current.has(t.id)) return;
      savedExpiry.current.add(t.id);
      updateDoc(doc(getFirestore(), 'teams', t.id), {
        status: 'expired',
        expiresAt: Timestamp.fromMillis(t.expiresMs),
        archivedAt: serverTimestamp(),
      }).catch((e) => console.error('Save expired status error:', e));
    });
  }, [savedTeams, now]);

  useEffect(() => {
    const db = getFirestore();
    return onSnapshot(query(collection(db, 'teams'), orderBy('createdAt', 'desc')), (snap) => {
      setTeams(snap.docs.map((d) => {
        const x: any = d.data({ serverTimestamps: 'estimate' });
        // Database timestamp for new teams; older teams only have the createdAt string
        const createdMs = toMs(x.createdAtServer || x.createdAt);
        return {
          createdMs,
          expiresMs: x.expiresAt ? toMs(x.expiresAt) : createdMs ? createdMs + TEAM_LIFETIME_MS : 0,
          id: d.id, name: x.name || '', type: x.type || 'N/A', status: x.status || 'active',
          leaderId: x.leaderId || '', leaderName: x.leaderName || '',
          memberIds: x.memberIds || [], members: x.members || [], created: fmtDate(x.createdAt),
        };
      }));
    }, (e) => console.error('Teams listener error:', e));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const db = getFirestore();
        let snap = await getDocs(collection(db, 'manage_users'));
        if (snap.empty) snap = await getDocs(collection(db, 'users'));
        const list: Responder[] = [];
        snap.forEach((d) => {
          const x: any = d.data();
          if (x.isDeleted || x.status === 'inactive') return;
          if (isEoc(x)) return; // only responder personnel, not EOC accounts
          const name = x.name || x.fullName || x.displayName || '';
          if (!name) return;
          list.push({ id: x.uid || d.id, name, role: x.role || 'Responder', phone: x.phone || '', email: x.email || '' });
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setResponders(list);
      } catch (e) { console.error('Load responders error:', e); }
    })();
  }, []);

  const stats = useMemo(() => ({
    total: teams.length,
    active: currentTeams.filter((t) => t.status === 'active').length,
    archived: teams.length - currentTeams.length,
    members: currentTeams.reduce((n, t) => n + (t.memberIds.length || t.members.length), 0),
  }), [teams, currentTeams]);

  // Responders who belong to ANOTHER team are hidden from the leader / member pickers.
  // The team being edited is skipped so its own people stay selectable.
  const assignedIds = useMemo(() => {
    const ids = new Set<string>();
    currentTeams.forEach((t) => {
      if (t.id === editingId) return;
      if (t.leaderId) ids.add(t.leaderId);
      t.memberIds.forEach((id) => ids.add(id));
      t.members.forEach((m) => m.id && ids.add(m.id));
    });
    return ids;
  }, [currentTeams, editingId]);

  // Current team's people who are no longer in the responders list (e.g. deactivated users)
  // are still shown so they are not silently dropped when editing.
  const pool = useMemo<Responder[]>(() => {
    const list = [...responders];
    const known = new Set(list.map((r) => r.id));
    const t = teams.find((x) => x.id === editingId);
    if (t) {
      if (t.leaderId && !known.has(t.leaderId)) {
        list.push({ id: t.leaderId, name: t.leaderName || 'Unknown', role: 'Leader', phone: '', email: '' });
        known.add(t.leaderId);
      }
      t.members.forEach((m) => {
        if (m.id && !known.has(m.id)) {
          list.push({ id: m.id, name: m.name, role: m.role, phone: m.contact, email: '' });
          known.add(m.id);
        }
      });
    }
    return list;
  }, [responders, teams, editingId]);

  const freeResponders = pool.filter((r) => !assignedIds.has(r.id));

  const shown = teams.filter((t) => {
    const s = search.trim().toLowerCase();
    return (!s || t.name.toLowerCase().includes(s) || t.leaderName.toLowerCase().includes(s))
      && (typeFilter === 'all' || t.type === typeFilter)
      && isArchived(t) === (statusFilter === 'archived');
  });

  const openModal = () => {
    setEditingId(null);
    setTeamName(''); setTeamType(''); setLeaderId(''); setMemberIds([]); setMemberSearch(''); setError('');
    setShowModal(true);
  };

  const openEdit = (t: Team) => {
    setMenuId(null);
    setEditingId(t.id);
    setTeamName(t.name);
    setTeamType(t.type === 'N/A' ? '' : t.type);
    setLeaderId(t.leaderId);
    // memberIds in Firestore include the leader, but the picker only holds the other members
    const ids = t.memberIds.length ? t.memberIds : t.members.map((m) => m.id);
    setMemberIds(ids.filter((id) => id && id !== t.leaderId));
    setMemberSearch('');
    setError('');
    setShowModal(true);
  };

  const closeModal = () => { setShowModal(false); setEditingId(null); };

  const pickLeader = (id: string) => {
    setLeaderId(id);
    setMemberIds((m) => m.filter((x) => x !== id));
  };

  const toggleMember = (id: string) =>
    setMemberIds((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));

  const availableMembers = freeResponders.filter((r) => {
    if (r.id === leaderId) return false;
    const s = memberSearch.trim().toLowerCase();
    return !s || r.name.toLowerCase().includes(s) || r.role.toLowerCase().includes(s);
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const name = teamName.trim();
    if (!name) return setError('Enter a team name.');
    // Numbers-only names (e.g. 123454) are rejected; a name needs at least one letter (e.g. Alpha7)
    if (!/\p{L}/u.test(name))
      return setError('Team name cannot be numbers only. Include at least one letter, e.g. Alpha7.');
    if (editingId && !currentTeams.some((t) => t.id === editingId))
      return setError('This team has expired or was archived. Create a new team instead.');
    if (currentTeams.some((t) => t.id !== editingId && t.name.trim().toLowerCase() === name.toLowerCase()))
      return setError('A team with this name already exists.');
    const type = teamType.trim(); // free text; the dropdown only suggests
    if (!type) return setError('Enter a team type.');
    if (!leaderId) return setError('Select a team leader.');
    if (memberIds.length === 0) return setError('Select at least one team member.');

    const leader = pool.find((r) => r.id === leaderId)!;
    const members = pool.filter((r) => memberIds.includes(r.id))
      .map((r) => ({ id: r.id, name: r.name, role: r.role, contact: r.phone }));

    const data = {
      name, type,
      leaderId, leaderName: leader.name,
      memberIds: [leaderId, ...memberIds],
      members,
    };

    setSaving(true);
    try {
      const db = getFirestore();
      if (editingId) {
        // status and createdAt are left untouched
        await updateDoc(doc(db, 'teams', editingId), data);
      } else {
        const ref = await addDoc(collection(db, 'teams'), {
          ...data, status: 'active', createdAt: new Date().toISOString(),
          createdAtServer: serverTimestamp(),
        });
        console.log('Team saved:', ref.id);

        // Expiry = database creation time + 24 hours
        try {
          const created: any = (await getDoc(ref)).data()?.createdAtServer;
          await updateDoc(ref, { expiresAt: Timestamp.fromMillis(created.toMillis() + TEAM_LIFETIME_MS) });
        } catch (expiryErr) {
          console.error('Set expiry error:', expiryErr);
        }

        // Separate try/catch: the team is already saved, so a messaging error
        // must not keep the form open and cause a duplicate submission.
        try {
          await sendTeamAssignmentMessages(db, {
            teamId: ref.id, teamName: name, teamType: type, leaderId, leaderName: leader.name, members,
          });
        } catch (notifyErr) {
          console.error('Team notification error:', notifyErr);
          alert(`Team "${name}" was created, but the responders could not be notified.`);
        }
      }
      closeModal();
      setToast(`Team "${name}" ${editingId ? 'updated' : 'created'}`);
      setTimeout(() => setToast(''), 3500);
    } catch (err: any) {
      console.error('Save team error:', err);
      setError(
        err?.code === 'permission-denied'
          ? 'Permission denied. Sign in as an admin and make sure the Firestore rules for "teams" are published.'
          : err?.message || `Could not ${editingId ? 'update' : 'create'} the team. Try again.`
      );
    } finally { setSaving(false); }
  };

  // ── Team messaging ─────────────────────────────────────────
  const openMessage = (t: Team) => {
    setMenuId(null);
    setMsgTeam(t);
    setMsgText('');
    setMsgError('');
  };

  const closeMessage = () => { if (!msgSending) setMsgTeam(null); };

  const sendTeamMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgTeam) return;
    const text = msgText.trim();
    if (!text) return setMsgError('Type a message first.');

    setMsgSending(true);
    setMsgError('');
    try {
      const db = getFirestore();
      // Recipients come from the saved team document, not from what's on screen
      const snap = await getDoc(doc(db, 'teams', msgTeam.id));
      if (!snap.exists()) throw new Error('This team no longer exists.');
      const x: any = snap.data();
      if (x.status === 'expired' || x.status === 'archived')
        throw new Error('This team has expired or was archived.');

      const ids = new Set<string>();
      if (x.leaderId) ids.add(x.leaderId);
      (x.memberIds || []).forEach((id: string) => id && ids.add(id));
      (x.members || []).forEach((m: any) => m?.id && ids.add(m.id));
      if (ids.size === 0) throw new Error('This team has no members to message.');

      const batch = writeBatch(db);
      ids.forEach((userId) => {
        batch.set(doc(collection(db, 'responder_messages')), {
          userId,
          teamId: msgTeam.id,
          teamName: x.name || msgTeam.name,
          from: 'Admin',
          subject: `Team Message: ${x.name || msgTeam.name}`,
          message: text,
          priority: 'normal',
          read: false,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();

      const count = ids.size;
      setMsgTeam(null);
      setToast(`Message sent to ${count} member${count > 1 ? 's' : ''} of "${msgTeam.name}"`);
      setTimeout(() => setToast(''), 3500);
    } catch (err: any) {
      console.error('Send team message error:', err);
      setMsgError(
        err?.code === 'permission-denied'
          ? 'Permission denied. Make sure the Firestore rules allow writing to "responder_messages".'
          : err?.message || 'Could not send the message. Try again.'
      );
    } finally { setMsgSending(false); }
  };

  return (
    <div className="tm">
      {toast && <div className="tm-toast" role="status">✓ {toast}</div>}
      <div className="tm-head">
        <div>
          <div className="tm-brand"><span className="tm-brand-a">CDRRMO</span><span className="tm-brand-line" /><span className="tm-brand-b">Team Management</span></div>
          <p className="tm-sub">Create and manage emergency response teams</p>
        </div>
        <button className="tm-primary" onClick={openModal}><span className="tm-plus">+</span> Create New Team</button>
      </div>

      <div className="tm-band">
        <div className="tm-stats">
          <div className="tm-stat"><strong>{stats.total}</strong><span>Total teams</span></div>
          <div className="tm-stat"><strong>{stats.active}</strong><span>Active teams</span></div>
          <div className="tm-stat"><strong>{stats.members}</strong><span>Total members</span></div>
          <div className="tm-stat"><strong>{stats.archived}</strong><span>Archived teams</span></div>
        </div>

        <div className="tm-filters">
          <div className="tm-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3B6DF0" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
            <input placeholder="Search by team name or leader..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="tm-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">All Types</option>
            {typeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <div className="tm-pills">
            <button className={statusFilter === 'active' ? 'on' : ''} onClick={() => setStatusFilter('active')}><span className="tm-dot" />Active</button>
            <button className={statusFilter === 'archived' ? 'on' : ''} onClick={() => setStatusFilter('archived')}><span className="tm-dot blue" />Archived Teams</button>
          </div>
        </div>
      </div>

      <div className="tm-scroll">
        <div className="tm-table">
          <div className="tm-row tm-th">
            <span>Team</span><span>Type</span><span>Status</span><span>Leader</span><span>Members</span><span>Created / Expires</span><span className="tm-end">Action</span>
          </div>
          {shown.length === 0 && <div className="tm-empty">No teams found</div>}
          {shown.map((t) => (
            <div className="tm-row" key={t.id}>
              <span className="tm-team">
                <span className="tm-avatar">{initials(t.name)}{t.status === 'active' && <i className="tm-online" />}</span>
                <span className="tm-team-text"><strong>{t.name}</strong><small>{t.members.length ? `${t.members.length} member${t.members.length > 1 ? 's' : ''} + leader` : 'No members'}</small></span>
              </span>
              <span><b className="tm-badge">{t.type}</b></span>
              <span><b className={`tm-status ${t.status}`}><i />{t.status.toUpperCase()}</b></span>
              <span className="tm-info">{t.leaderName || 'N/A'}</span>
              <span className="tm-info">{t.memberIds.length || t.members.length}</span>
              <span className="tm-info">
                <span style={{ display: 'block' }}>Created: {fmtDateTime(t.createdMs)}</span>
                <span style={{ display: 'block' }}>Expires: {fmtDateTime(t.expiresMs)}</span>
                <small style={{ display: 'block', fontWeight: 700 }}>
                  {isArchived(t) ? (t.status === 'expired' ? 'Expired' : 'Archived early') : t.expiresMs ? fmtLeft(t.expiresMs - now) : 'N/A'}
                </small>
              </span>
              <span className="tm-end tm-menu-wrap">
                {!isArchived(t) && (
                  <>
                    <button
                      className="tm-kebab tm-msg"
                      style={{ marginRight: 6 }}
                      aria-label={`Message ${t.name}`}
                      title="Message team"
                      onClick={() => openMessage(t)}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" />
                      </svg>
                    </button>
                    <button className="tm-kebab" aria-label="Team actions" onClick={() => setMenuId(menuId === t.id ? null : t.id)}>⋮</button>
                    {menuId === t.id && (
                      <>
                        <div className="tm-back" onClick={() => setMenuId(null)} />
                        <div className="tm-menu">
                          <button onClick={() => openEdit(t)}>Edit team</button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>

      {showModal && (
        <div className="tm-overlay" onClick={() => !saving && closeModal()}>
          <form className="tm-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSave} noValidate>
            <div className="tm-mhead">
              <div>
                <h2>{isEditing ? 'Edit Team' : 'Create New Team'}</h2>
                <p>{isEditing ? 'Change the team name, leader, or members' : 'Choose a leader and members from registered responders'}</p>
              </div>
              <button type="button" className="tm-x" onClick={closeModal} aria-label="Close">✕</button>
            </div>

            <div className="tm-mbody">
              <div className="tm-grid2">
                <label>Team name
                  <input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="e.g. Rescue Alpha" />
                </label>
                <label>Team type
                  <input
                    value={teamType}
                    onChange={(e) => setTeamType(e.target.value)}
                    placeholder="Type or pick a team type"
                    list="tm-type-options"
                    autoComplete="off"
                  />
                  <datalist id="tm-type-options">
                    {typeOptions.map((t) => <option key={t} value={t} />)}
                  </datalist>
                </label>
              </div>

              <label>Team leader
                <select value={leaderId} onChange={(e) => pickLeader(e.target.value)}>
                  <option value="">{freeResponders.length ? 'Select team leader' : 'No available responders'}</option>
                  {freeResponders.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.role}</option>)}
                </select>
              </label>

              <div>
                <div className="tm-mtop"><span>Team members</span><small>{memberIds.length} selected</small></div>
                <input className="tm-msearch" placeholder="Search responders..." value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)} />
                <div className="tm-mlist">
                  {availableMembers.length === 0 && <p className="tm-mnone">{freeResponders.length === 0 ? 'All registered responders already belong to a team.' : 'No responders match your search.'}</p>}
                  {availableMembers.map((r) => {
                    const on = memberIds.includes(r.id);
                    return (
                      <button type="button" key={r.id} className={`tm-mitem ${on ? 'on' : ''}`} onClick={() => toggleMember(r.id)} aria-pressed={on}>
                        <span className="tm-mav">{initials(r.name)}</span>
                        <span className="tm-mi"><strong>{r.name}</strong><small>{r.role}{r.phone ? ` · ${r.phone}` : ''}</small></span>
                        <span className="tm-chk">{on ? '✓' : ''}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

            </div>

            {error && <div className="tm-err tm-merr" role="alert">{error}</div>}

            <div className="tm-mfoot">
              <button type="button" className="tm-ghost" onClick={closeModal} disabled={saving}>Cancel</button>
              <button type="submit" className="tm-primary" disabled={saving}>
                {saving ? (isEditing ? 'Saving...' : 'Creating...') : (isEditing ? 'Save Changes' : 'Create Team')}
              </button>
            </div>
          </form>
        </div>
      )}

      {msgTeam && (
        <div className="tm-overlay" onClick={closeMessage}>
          <form className="tm-modal" onClick={(e) => e.stopPropagation()} onSubmit={sendTeamMessage} noValidate>
            <div className="tm-mhead">
              <div>
                <h2>Message {msgTeam.name}</h2>
                <p>Sent to the leader and all {msgTeam.memberIds.length || msgTeam.members.length + 1} team members</p>
              </div>
              <button type="button" className="tm-x" onClick={closeMessage} aria-label="Close">✕</button>
            </div>

            <div className="tm-mbody">
              <label>Message
                <textarea
                  className="tm-mtext"
                  rows={6}
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Type your message to the team..."
                  autoFocus
                />
              </label>
            </div>

            {msgError && <div className="tm-err tm-merr" role="alert">{msgError}</div>}

            <div className="tm-mfoot">
              <button type="button" className="tm-ghost" onClick={closeMessage} disabled={msgSending}>Cancel</button>
              <button type="submit" className="tm-primary" disabled={msgSending}>
                {msgSending ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default CreateTeam;