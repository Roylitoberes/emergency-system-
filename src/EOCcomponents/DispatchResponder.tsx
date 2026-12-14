// EOCcomponents/DispatchResponders.tsx
import React, { useState, useEffect } from 'react';
import '../css/DispatchResponders.css';
import { firestore } from '../firebase';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  serverTimestamp,
  where,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import { sendPushToUser } from '../services/sendPushNotification';

// ============================================================
// ✅ HELPER: Log any activity to the dashboard feed
// ============================================================
const logActivity = async (payload: { icon: string; tone: string; title: string; meta: string }) => {
  try {
    await setDoc(doc(collection(firestore, 'activity_feed')), {
      type: 'activity',
      icon: payload.icon,
      tone: payload.tone,
      title: payload.title,
      meta: payload.meta,
      time: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Failed to log activity:', err);
  }
};

// ✅ Normalize incident type for clean dashboard display
function normalizeIncidentType(raw?: string, specific?: string | null): string {
  if (!raw && !specific) return 'Incident';
  const s = String(raw || '').toLowerCase();
  if (s.includes('fire')) return 'Fire';
  if (s.includes('flood')) return 'Flood';
  if (s.includes('typhoon') || s.includes('storm') || s.includes('bagyo')) return 'Typhoon';
  if (s.includes('earthquake') || s.includes('quake') || s.includes('lindol')) return 'Earthquake';
  if (s.includes('landslide') || s.includes('mudslide')) return 'Landslide';
  if (s.includes('accident') || s.includes('vehic') || s.includes('colli') || s.includes('bangga')) return 'Accident';
  if (s.includes('medic') || s.includes('health') || s.includes('injur') || s.includes('sakit')) return 'Medical';
  if (s.includes('crime') || s.includes('theft') || s.includes('robber') || s.includes('holdap')) return 'Crime';
  if (s.includes('other')) {
    if (specific && String(specific).trim()) return `Others – ${String(specific).trim()}`;
    return 'Others';
  }
  const cleaned = String(raw || '')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/[\u{2600}-\u{27BF}]/gu, '')
    .replace(/^[^\w]+/g, '')
    .trim();
  return cleaned || 'Incident';
}

interface Incident {
  id: string;
  type: string;
  specificType?: string | null;
  location: string;
  date: string;
  time: string;
  status: string;
  description: string;
  verifiedBy: string;
  forwardedBy: string;
  forwardedTime: string;
  photos?: string[];
  photoUrl?: string | null;
  hasPhoto?: boolean;
  lat?: number;
  lng?: number;
  address?: string;
  reporter?: {
    fullName: string;
    phoneNumber: string;
  };
  source?: string;
  firebaseId?: string;
  createdAt?: any;
  progressStep?: number;
  isDispatched?: boolean;
  casualties?: {
    injured: number;
    fatalities: number;
    trapped: number;
  };
}

// ✅ A "unit" is now a TEAM created in the Create Team page
interface TeamMember {
  id: string;
  name: string;
  role: string;
}

interface Unit {
  id: string;            // team id
  name: string;          // team name
  code: string;
  type: string;          // e.g. "Rescue Team"
  capability: string;    // e.g. "Leader: Juan Dela Cruz"
  eta: string;
  available: boolean;
  userId?: string;       // only set when expanded to a single responder (for notifications)
  role?: string;
  teamType?: string;     // raw team type: Rescue, Medical, Fire...
  teamName?: string;
  leaderId?: string;
  leaderName?: string;
  memberIds?: string[];  // leader + members
  members?: TeamMember[];
}

interface DispatchRespondersProps {
  onDispatchComplete?: (incident: Incident) => void;
  onNavigateToDashboard?: () => void;
}

const getSeverity = (type: string): string => {
  const typeLower = type.toLowerCase();
  if (typeLower.includes('fire') || typeLower.includes('emergency')) return 'emergency';
  if (typeLower.includes('accident') || typeLower.includes('vehicle')) return 'high';
  if (typeLower.includes('medical')) return 'high';
  return 'medium';
};

// ============================================================
// ✅ UNIT FILTER (All Units / Specific Response Unit)
//    "Specific" keeps only the teams whose Team Type fits the incident.
// ============================================================
type UnitFilterMode = 'all' | 'specific';

const getIncidentTypeKey = (type?: string, specific?: string | null): string => {
  const s = `${type || ''} ${specific || ''}`.toLowerCase();
  if (s.includes('flood rescue')) return 'Flood Rescue';
  if (s.includes('firetruck') || s.includes('fire truck')) return 'Firetruck';
  if (s.includes('road assistance') || s.includes('road')) return 'Road Assistance';
  if (s.includes('ambulance')) return 'Ambulance';
  if (s.includes('police')) return 'Police';
  if (s.includes('fire')) return 'Fire';
  if (s.includes('flood')) return 'Flood';
  if (s.includes('crime') || s.includes('theft') || s.includes('robber') || s.includes('holdap')) return 'Crime';
  if (s.includes('medic') || s.includes('health') || s.includes('injur') || s.includes('sakit')) return 'Medical';
  if (s.includes('accident') || s.includes('vehic') || s.includes('colli') || s.includes('bangga')) return 'Accident';
  return 'Other';
};

// Incident (or LoRa vehicle) type → one of 6 categories
const getUnitInfoKey = (key: string): string => {
  switch (key) {
    case 'Firetruck': return 'Fire';
    case 'Ambulance': return 'Medical';
    case 'Flood Rescue': return 'Flood';
    case 'Police': return 'Crime';
    case 'Road Assistance': return 'Accident';
    case 'Fire':
    case 'Medical':
    case 'Flood':
    case 'Crime':
    case 'Accident':
      return key;
    default: return 'Other';
  }
};

// Category → Team Types (from Create Team) that can respond. Empty = every team.
const TEAM_TYPES_BY_CATEGORY: Record<string, string[]> = {
  Fire: ['Fire', 'Rescue'],
  Medical: ['Medical'],
  Flood: ['Flood', 'Rescue', 'Evacuation'],
  Crime: ['Communications'],
  Accident: ['Medical', 'Rescue', 'Communications'],
  Other: [],
};

// ============================================================
// ✅ HELPER: IDs of responders currently busy.
//    Busy = dispatched / enroute / on_scene on an incident that
//    does NOT yet have a final report.
//    Returns null if the lookup failed.
// ============================================================
const getBusyResponderIds = async (): Promise<Set<string> | null> => {
  const busyIds = new Set<string>();
  const db = firestore;

  try {
    const finishedIncidents = new Set<string>();
    const finalSnap = await getDocs(collection(db, 'final_reports'));
    finalSnap.forEach((d) => {
      finishedIncidents.add(d.id);
      const data = d.data();
      if (data.incidentId) finishedIncidents.add(String(data.incidentId));
    });

    const notificationsRef = collection(db, 'responder_notifications');
    for (const status of ['dispatched', 'enroute', 'on_scene']) {
      const snap = await getDocs(query(notificationsRef, where('status', '==', status)));
      snap.forEach((d) => {
        const data = d.data();
        const uid = data.userId || data.responderUid;
        const incidentId = data.incidentId ? String(data.incidentId) : '';
        if (uid && !finishedIncidents.has(incidentId)) busyIds.add(uid);
      });
    }

    const trackingRef = collection(db, 'responder_tracking');
    for (const status of ['enroute', 'on_scene']) {
      const snap = await getDocs(query(trackingRef, where('status', '==', status)));
      snap.forEach((d) => {
        const data = d.data();
        const uid = data.responderId;
        const incidentId = String(data.incidentId || d.id);
        if (uid && !finishedIncidents.has(incidentId)) busyIds.add(uid);
      });
    }

    return busyIds;
  } catch (err) {
    console.error('Error fetching busy responders:', err);
    return null;
  }
};

// ✅ A team is busy when ANY of its members is busy
const isTeamBusy = (team: Unit, busy: Set<string>): boolean =>
  (team.memberIds || []).some((id) => busy.has(id));

// ✅ Expand a team into one notification target per member (leader first)
const getTeamMemberUnits = (team: Unit): Unit[] => {
  const people: TeamMember[] = [];
  if (team.leaderId) people.push({ id: team.leaderId, name: team.leaderName || 'Team Leader', role: 'Team Leader' });
  (team.members || []).forEach((m) => {
    if (m.id && m.id !== team.leaderId) people.push(m);
  });
  return people.map((p) => ({
    ...team,
    id: p.id,
    userId: p.id,
    name: p.name,
    role: p.role,
    teamName: team.name,
  }));
};

const sendNotificationToResponder = async (incident: Incident, unit: Unit) => {
  try {
    const notificationRef = collection(firestore, 'responder_notifications');

    const reporterName =
      incident.reporter?.fullName || (incident as any).reporterName || (incident as any).name || null;
    const reporterPhone =
      incident.reporter?.phoneNumber || (incident as any).reporterPhone || (incident as any).phone || null;

    await setDoc(doc(notificationRef), {
      userId: unit.userId,
      incidentId: incident.id,
      type: incident.type || 'Unknown Incident',
      specificType: incident.specificType || null,
      location: incident.location || 'Unknown location',
      description: incident.description || 'No description',
      date: incident.date || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
      time: incident.time || new Date().toLocaleTimeString(),
      status: 'dispatched',
      severity: getSeverity(incident.type),
      photoUrl: incident.photoUrl || null,
      lat: incident.lat || 0,
      lng: incident.lng || 0,
      casualties: incident.casualties || { injured: 0, fatalities: 0, trapped: 0 },

      reporterName,
      reporterPhone,
      reporter: incident.reporter || null,
      phone: reporterPhone,

      assignedBy: 'EOC Dispatch',
      dispatchedAt: new Date().toISOString(),
      createdAt: serverTimestamp(),
      read: false,
      isAssignedToUser: true,
      unitName: unit.teamName || unit.name,
      teamName: unit.teamName || null,
      unitCode: unit.code,
      unitType: unit.type,
      eta: unit.eta,
      responderUid: unit.userId,
    });

    return true;
  } catch (error) {
    console.error(`❌ Error sending notification to ${unit.name}:`, error);
    return false;
  }
};

const DispatchResponders: React.FC<DispatchRespondersProps> = ({
  onDispatchComplete,
  onNavigateToDashboard,
}) => {
  const [selectedIncident, setSelectedIncident] = useState<string>('');
  const [selectedUnits, setSelectedUnits] = useState<string[]>([]);
  const [allIncidents, setAllIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [units, setUnits] = useState<Unit[]>([]); // teams from Create Team
  const [loadingUnits, setLoadingUnits] = useState<boolean>(true);

  const [progressStep, setProgressStep] = useState<number>(1);
  const [busyResponderIds, setBusyResponderIds] = useState<Set<string>>(new Set());
  const [unitFilterMode, setUnitFilterMode] = useState<UnitFilterMode>('all');
  const [dispatchedIds, setDispatchedIds] = useState<Set<string>>(new Set());
  const [showConfirm, setShowConfirm] = useState<boolean>(false); // confirmation popup

  // ============================================================
  // ✅ Live list of ACTIVE teams created in the Create Team page
  // ============================================================
  useEffect(() => {
    const unsub = onSnapshot(
      collection(firestore, 'teams'),
      (snap) => {
        const list: Unit[] = [];
        snap.forEach((d) => {
          const x: any = d.data();
          if ((x.status || 'active') !== 'active') return;

          const members: TeamMember[] = (Array.isArray(x.members) ? x.members : [])
            .filter((m: any) => m && m.id)
            .map((m: any) => ({ id: m.id, name: m.name || 'Responder', role: m.role || 'Responder' }));
          const memberIds: string[] = Array.isArray(x.memberIds) && x.memberIds.length
            ? x.memberIds
            : members.map((m) => m.id);
          const teamType = x.type || 'Response';

          list.push({
            id: d.id,
            name: x.name || 'Unnamed Team',
            code: `${String(teamType).slice(0, 3).toUpperCase()}-${d.id.slice(0, 3).toUpperCase()}`,
            type: `${teamType} Team`,
            capability: x.leaderName ? `Leader: ${x.leaderName}` : 'Emergency Response',
            eta: '8 mins',
            available: true,
            teamType,
            leaderId: x.leaderId || '',
            leaderName: x.leaderName || '',
            memberIds,
            members,
          });
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setUnits(list);
        setLoadingUnits(false);
      },
      (err) => {
        console.error('❌ Error loading teams:', err);
        setUnits([]);
        setLoadingUnits(false);
      }
    );
    return () => unsub();
  }, []);

  // ============================================================
  // ✅ Poll busy responders so Available Units stays accurate
  // ============================================================
  useEffect(() => {
    let cancelled = false;
    const refreshBusy = async () => {
      const ids = await getBusyResponderIds();
      if (ids && !cancelled) setBusyResponderIds(ids);
    };
    refreshBusy();
    const interval = setInterval(refreshBusy, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const saveProgressToStorage = (incidentId: string, step: number) => {
    try {
      const progressData = localStorage.getItem('incidentProgress');
      const progressMap: Record<string, number> = progressData ? JSON.parse(progressData) : {};
      progressMap[incidentId] = step;
      localStorage.setItem('incidentProgress', JSON.stringify(progressMap));
    } catch (e) {
      console.error('Error saving progress:', e);
    }
  };

  const loadProgressFromStorage = (incidentId: string): number => {
    try {
      const progressData = localStorage.getItem('incidentProgress');
      if (progressData) {
        const savedStep = JSON.parse(progressData)[incidentId];
        if (savedStep) return savedStep;
      }
    } catch (e) {
      console.error('Error loading progress:', e);
    }
    return 1;
  };

  const getStatusFromProgress = (step: number): string => {
    switch (step) {
      case 1: return 'Verified';
      case 2: return 'Units Selected';
      case 3: return 'Dispatched';
      case 4: return 'En Route';
      case 5: return 'Arrived';
      default: return 'Waiting';
    }
  };

  const updateProgress = (step: number) => {
    setProgressStep(step);
    if (selectedIncident) {
      saveProgressToStorage(selectedIncident, step);
      const newStatus = getStatusFromProgress(step);
      setAllIncidents((prev) =>
        prev.map((incident) =>
          incident.id === selectedIncident ? { ...incident, status: newStatus, progressStep: step } : incident
        )
      );
    }
  };

  const getCasualtiesText = (casualties: any) => {
    if (!casualties) return 'No casualties reported';
    const parts = [];
    if (casualties.injured > 0) parts.push(`👨‍⚕️ ${casualties.injured} Injured`);
    if (casualties.fatalities > 0) parts.push(`💀 ${casualties.fatalities} Fatalities`);
    if (casualties.trapped > 0) parts.push(`🚧 ${casualties.trapped} Trapped`);
    return parts.length > 0 ? parts.join(' • ') : 'No casualties reported';
  };

  const getCasualtiesTotal = (casualties: any) => {
    if (!casualties) return 0;
    return (casualties.injured || 0) + (casualties.fatalities || 0) + (casualties.trapped || 0);
  };

  const updateIncidentReportsStatus = async (incidentId: string) => {
    try {
      const reportsRef = collection(firestore, 'incident_reports');
      const querySnapshot = await getDocs(query(reportsRef, where('incidentId', '==', incidentId)));

      if (!querySnapshot.empty) {
        await updateDoc(doc(firestore, 'incident_reports', querySnapshot.docs[0].id), {
          status: 'dispatched',
          updatedAt: serverTimestamp(),
        });
        return true;
      }

      const incident = allIncidents.find((i) => i.id === incidentId);
      if (incident) {
        await setDoc(doc(collection(firestore, 'incident_reports')), {
          incidentId,
          incidentType: incident.type || 'Unknown',
          specificType: incident.specificType || null,
          location: {
            address: incident.address || incident.location || 'Unknown location',
            coordinates: {
              latitude: incident.lat || 14.5995,
              longitude: incident.lng || 120.9842,
            },
          },
          description: incident.description || 'No description provided',
          reporter: incident.reporter || { fullName: 'Unknown', phoneNumber: 'N/A' },
          casualties: incident.casualties || { injured: 0, fatalities: 0, trapped: 0 },
          status: 'dispatched',
          submittedAt: incident.time || new Date().toISOString(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          photoUrl: incident.photoUrl || null,
          hasPhoto: incident.hasPhoto || false,
          userId: 'eoc-user',
          isAnonymous: false,
          eta: '10-15 minutes',
          responder: 'BFP Response Team',
        });
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error updating incident_reports:', error);
      return false;
    }
  };

  const updateIncidentQueueStatus = async (incidentId: string) => {
    try {
      const queueRef = collection(firestore, 'incident_queue');
      const querySnapshot = await getDocs(query(queueRef, where('incidentId', '==', incidentId)));
      if (!querySnapshot.empty) {
        await updateDoc(doc(firestore, 'incident_queue', querySnapshot.docs[0].id), {
          status: 'dispatched',
          updatedAt: serverTimestamp(),
        });
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error updating incident_queue:', error);
      return false;
    }
  };

  const updateForwardedIncidentStatus = async (incidentId: string) => {
    try {
      const forwardedRef = collection(firestore, 'forwarded_incidents');
      const querySnapshot = await getDocs(query(forwardedRef, where('id', '==', incidentId)));
      if (!querySnapshot.empty) {
        await updateDoc(doc(firestore, 'forwarded_incidents', querySnapshot.docs[0].id), {
          status: 'Dispatched',
          progressStep: 3,
          updatedAt: serverTimestamp(),
        });
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error updating forwarded_incidents:', error);
      return false;
    }
  };

  const createMonitoringStatus = async (incident: Incident, teams: Unit[]) => {
    try {
      const teamNames = teams.map((u) => u.name).join(', ');
      await setDoc(doc(collection(firestore, 'monitoring_status')), {
        id: incident.id,
        type: incident.type || 'Unknown',
        specificType: incident.specificType || null,
        title: incident.type || 'Incident',
        barangay: incident.location || 'Unknown location',
        responder: teamNames || 'Unassigned',
        status: 'dispatched',
        time: incident.time || new Date().toLocaleTimeString(),
        progress: 3,
        severity: getSeverity(incident.type),
        awaitingReport: false,
        needsBackup: false,
        backupDispatched: false,
        date: incident.date || new Date().toLocaleDateString(),
        location: incident.location || 'Unknown location',
        fullDate: incident.date || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        lat: incident.lat || 14.5995,
        lng: incident.lng || 120.9842,
        description: incident.description || 'No description',
        dispatchedUnits: teamNames,
        dispatchTime: new Date().toLocaleString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    } catch (error) {
      console.error('Error creating monitoring status:', error);
      return false;
    }
  };

  useEffect(() => {
    try {
      const q = query(collection(firestore, 'forwarded_incidents'), orderBy('createdAt', 'desc'));

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const incidents: Incident[] = [];
          snapshot.forEach((d) => {
            const data = d.data();
            let step = data.progressStep || 1;
            const savedStep = loadProgressFromStorage(data.id || d.id);
            if (savedStep > step) step = savedStep;

            incidents.push({
              id: data.id || d.id,
              type: data.type || 'Unknown',
              specificType: data.specificType || null,
              location: data.location || 'Unknown location',
              date: data.date || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
              time: data.time || new Date().toLocaleTimeString(),
              status: getStatusFromProgress(step),
              description: data.description || 'No description',
              verifiedBy: data.verifiedBy || 'EOC Intake Officer',
              forwardedBy: data.forwardedBy || 'EOC Intake Officer',
              forwardedTime: data.forwardedTime || new Date().toLocaleString(),
              photos: data.photos || [],
              photoUrl: data.photoUrl || null,
              hasPhoto: data.hasPhoto || false,
              lat: data.lat || 0,
              lng: data.lng || 0,
              address: data.address || '',
              reporter: data.reporter || { fullName: 'Unknown', phoneNumber: 'N/A' },
              source: data.source || 'Mobile App',
              firebaseId: d.id,
              createdAt: data.createdAt,
              progressStep: step,
              isDispatched: ['dispatched', 'en route', 'arrived'].includes(String(data.status || '').toLowerCase()),
              casualties: data.casualties || { injured: 0, fatalities: 0, trapped: 0 },
            });
          });

          setAllIncidents(incidents);
          setLoading(false);
          // Keep the current selection; only pick the newest if nothing is selected
          if (incidents.length > 0) {
            setSelectedIncident((prev) => prev || incidents[0].id);
          }
        },
        (error) => {
          console.error('❌ Error listening to forwarded incidents:', error);
          setLoading(false);
        }
      );

      return () => unsubscribe();
    } catch (error) {
      console.error('❌ Firebase not available:', error);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedIncident) {
      const savedProgress = loadProgressFromStorage(selectedIncident);
      setProgressStep(savedProgress);

      setAllIncidents((prev) =>
        prev.map((incident) =>
          incident.id === selectedIncident
            ? { ...incident, status: getStatusFromProgress(savedProgress), progressStep: savedProgress }
            : incident
        )
      );

      const savedUnits = localStorage.getItem(`selectedUnits_${selectedIncident}`);
      if (savedUnits) {
        try {
          setSelectedUnits(JSON.parse(savedUnits));
        } catch (e) {
          console.error('Error loading saved units:', e);
        }
      } else {
        setSelectedUnits([]);
      }
    }
  }, [selectedIncident]);

  useEffect(() => {
    if (selectedIncident) {
      localStorage.setItem(`selectedUnits_${selectedIncident}`, JSON.stringify(selectedUnits));
    }
  }, [selectedUnits, selectedIncident]);

  const selectedIncidentData = allIncidents.find((i) => i.id === selectedIncident);

  const isAlreadyDispatched =
    !!selectedIncidentData &&
    (!!selectedIncidentData.isDispatched || dispatchedIds.has(selectedIncidentData.id));

  const handleUnitToggle = (unitId: string) => {
    if (isAlreadyDispatched) return;

    setSelectedUnits((prev) => {
      const newUnits = prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId];

      const currentIncident = allIncidents.find((i) => i.id === selectedIncident);
      const currentStep = currentIncident?.progressStep || progressStep;

      if (newUnits.length > 0 && currentStep < 3) updateProgress(3);
      else if (newUnits.length === 0 && currentStep < 3) updateProgress(2);
      return newUnits;
    });
  };

  const selectedUnitsData = units.filter((u) => selectedUnits.includes(u.id));
  const fastestETA = selectedUnitsData.length > 0 ? Math.min(...selectedUnitsData.map((u) => parseInt(u.eta))) : 0;

  // ✅ Teams where nobody is currently on an active dispatch
  const availableUnits = units.filter((u) => !isTeamBusy(u, busyResponderIds));

  const incidentTypeKey = getIncidentTypeKey(selectedIncidentData?.type, selectedIncidentData?.specificType);

  // ✅ All Units / Specific Response Unit (by Team Type)
  const displayUnits = availableUnits.filter((u) => {
    if (unitFilterMode !== 'specific') return true;
    const allowed = TEAM_TYPES_BY_CATEGORY[getUnitInfoKey(incidentTypeKey)] || [];
    return allowed.length === 0 || allowed.includes(u.teamType || '');
  });

  const handleDispatchAndNotify = async () => {
    if (isAlreadyDispatched) return;

    if (!selectedIncidentData) {
      alert('⚠️ Please select an incident to dispatch.');
      return;
    }

    if (selectedUnitsData.length === 0) {
      alert('⚠️ Please select at least one team to dispatch.');
      return;
    }

    setShowConfirm(false);
    setIsDispatching(true);
    updateProgress(3);

    // ✅ Every member of the dispatched teams becomes busy right away
    const memberUnits = selectedUnitsData.flatMap(getTeamMemberUnits);
    setBusyResponderIds((prev) => {
      const next = new Set(prev);
      selectedUnitsData.forEach((t) => (t.memberIds || []).forEach((id) => next.add(id)));
      return next;
    });

    try {
      await updateIncidentReportsStatus(selectedIncidentData.id);
      await updateIncidentQueueStatus(selectedIncidentData.id);
      await updateForwardedIncidentStatus(selectedIncidentData.id);
      await createMonitoringStatus(selectedIncidentData, selectedUnitsData);

      setDispatchedIds((prev) => new Set(prev).add(selectedIncidentData.id));

      // ✅ Notify the leader and every member of each selected team
      const results = await Promise.all(memberUnits.map((m) => sendNotificationToResponder(selectedIncidentData, m)));
      const successfulNotifications = results.filter(Boolean).length;

      const assignedTeamNames = selectedUnitsData.map((u) => u.name).join(', ') || 'CDRRMO Response Team';

      // ✅ Notify the reporter (NagaReady app)
      try {
        const allReports = await getDocs(collection(firestore, 'incident_reports'));
        let reporterUserId: string | null = null;

        allReports.forEach((d) => {
          const data = d.data();
          const matchesId =
            d.id === selectedIncidentData.id ||
            data.incidentId === selectedIncidentData.id ||
            data.reportId === selectedIncidentData.id;
          if (matchesId && data.userId && data.userId !== 'eoc-user') reporterUserId = data.userId;
        });

        if (reporterUserId) {
          const message = `Your emergency report has been dispatched and assigned to ${assignedTeamNames}. Please wait for a responder to accept your request.`;
          await setDoc(doc(collection(firestore, 'user_notifications')), {
            userId: reporterUserId,
            reportId: selectedIncidentData.id,
            title: '🚑 Report Dispatched',
            message,
            incidentType: selectedIncidentData.type || 'Unknown',
            assignedResponders: selectedUnitsData.map((u) => ({
              name: u.name,
              role: u.leaderName ? `Leader: ${u.leaderName}` : '',
              type: u.type || '',
              eta: u.eta || '',
            })),
            read: false,
            createdAt: serverTimestamp(),
            type: 'dispatch',
          });

          await sendPushToUser(reporterUserId, '🚑 Report Dispatched', message, {
            reportId: selectedIncidentData.id,
            type: 'dispatch',
          });
        } else {
          console.warn('⚠️ No real reporter userId found for:', selectedIncidentData.id);
        }
      } catch (notifError) {
        console.error('Error sending dispatched notification to reporter:', notifError);
      }

      // ✅ Dashboard activity feed
      try {
        const type = normalizeIncidentType(selectedIncidentData.type, selectedIncidentData.specificType);
        const location = selectedIncidentData.address || selectedIncidentData.location || 'unknown location';
        await logActivity({
          icon: 'send',
          tone: 'gold',
          title: 'Team dispatched',
          meta: `${assignedTeamNames} ${selectedUnitsData.length > 1 ? 'were' : 'was'} dispatched to the ${type} incident at ${location}`,
        });
      } catch (logErr) {
        console.error('Failed to log dispatch activity:', logErr);
      }

      const dispatchedIncident = {
        ...selectedIncidentData,
        status: 'Dispatched',
        dispatchedUnits: assignedTeamNames,
        dispatchTime: new Date().toLocaleString(),
        dispatched: true,
        isDispatched: true,
        progressStep: 3,
      };

      localStorage.setItem('dispatchedIncident', JSON.stringify(dispatchedIncident));

      sessionStorage.setItem(
        'selectedIncidentForMap',
        JSON.stringify({
          id: selectedIncidentData.id,
          lat: selectedIncidentData.lat || 10.3157,
          lng: selectedIncidentData.lng || 123.8854,
          title: selectedIncidentData.type,
          description: selectedIncidentData.description,
          location: selectedIncidentData.location,
          severity: 'high',
        })
      );

      alert(
        `✅ Incident ${selectedIncidentData.id} has been dispatched!\n\nTeams: ${assignedTeamNames}\nETA: ${fastestETA} mins\n\n📱 Notifications sent to ${successfulNotifications} responder(s)`
      );

      if (onDispatchComplete) onDispatchComplete(dispatchedIncident);

      if (onNavigateToDashboard) {
        onNavigateToDashboard();
      } else {
        window.location.href = '/dashboard';
      }
    } catch (error) {
      console.error('❌ Error during dispatch:', error);
      alert('❌ Failed to dispatch incident. Please try again.');
      updateProgress(2);
    } finally {
      setIsDispatching(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'waiting': return 'status-waiting';
      case 'verified': return 'status-verified';
      case 'units selected': return 'status-verified';
      case 'dispatched': return 'status-dispatched';
      case 'en route': return 'status-enroute';
      case 'arrived': return 'status-arrived';
      default: return 'status-pending';
    }
  };

  const getTypeIcon = (type: string) => {
    if (type.includes('Fire') || type.includes('Garage')) return '🔥';
    if (type.includes('Vehicle') || type.includes('Accident')) return '🚗';
    if (type.includes('Medical')) return '🚑';
    if (type.includes('Flood')) return '🌊';
    if (type.includes('Tree')) return '🌳';
    return '⚠️';
  };

  const getDisplayType = (incident: Incident | undefined) => {
    if (!incident) return 'Unknown';
    if (incident.type === 'Other' && incident.specificType && String(incident.specificType).trim().length > 0) {
      return `Others – ${incident.specificType}`;
    }
    return incident.type;
  };

  if (loading || loadingUnits) {
    return (
      <div className="dispatch-responders-page">
        <div className="loading-container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
          <div className="loading-spinner"></div>
          <p style={{ marginLeft: '16px', color: '#6B7280' }}>Loading incidents and teams...</p>
        </div>
      </div>
    );
  }

  const filterSelectStyle: React.CSSProperties = {
    alignSelf: 'flex-start',
    width: '160px',
    padding: '2px 8px',
    borderRadius: '8px',
    border: '1px solid #FFFFFF',
    fontSize: '11px',
    background: '#0F1B38',
    color: '#FFFFFF',
    cursor: 'pointer',
    height: '24px',
  };

  return (
    <div className="dispatch-responders-page">
      <div className="dispatch-responders-grid">
        <div className="incidents-details-row">
          <div className="details-column" style={{ width: '100%' }}>
            {selectedIncidentData ? (
              <>
                <div className="details-card">
                  <div className="details-header">
                    <div className="details-title-group">
                      <div className="details-icon-wrapper">
                        <span>{getTypeIcon(selectedIncidentData.type)}</span>
                      </div>
                      <h3>Incident Details</h3>
                    </div>
                    <span className={`status-badge ${getStatusColor(selectedIncidentData.status)}`}>
                      {selectedIncidentData.status}
                    </span>
                  </div>

                  <div className="details-main-layout">
                    <div className="details-info-section">

                      <div className="detail-row row-top">
                        <div className="detail-item">
                          <span className="detail-label">
                            {selectedIncidentData.source === 'LoRa Device' ? 'Vehicle Type' : 'Incident Type'}
                          </span>
                          <span className="detail-value">{getDisplayType(selectedIncidentData)}</span>
                        </div>

                        <div className="detail-item">
                          <span className="detail-label">Unit Filter</span>
                          <select
                            style={filterSelectStyle}
                            value={unitFilterMode}
                            onChange={(e) => setUnitFilterMode(e.target.value as UnitFilterMode)}
                          >
                            <option value="all">All Units</option>
                            <option value="specific">Specific Response Unit</option>
                          </select>
                        </div>

                        <div className="detail-item">
                          <span className="detail-label">Incident ID</span>
                          <span className="detail-value">{selectedIncidentData.id}</span>
                        </div>
                      </div>

                      <div className="detail-row">
                        <div className="detail-item">
                          <span className="detail-label">Reporter</span>
                          <span className="detail-value">{selectedIncidentData.reporter?.fullName || 'None'}</span>
                        </div>
                        <div className="detail-item">
                          <span className="detail-label">Contact Number</span>
                          <span className="detail-value">{selectedIncidentData.reporter?.phoneNumber || 'None'}</span>
                        </div>
                        <div className="detail-item">
                          <span className="detail-label">Location</span>
                          <span className="detail-value location-text">
                            <i className="fa fa-map-marker-alt"></i> {selectedIncidentData.location}
                          </span>
                        </div>
                        <div className="detail-item">
                          <span className="detail-label">Reported</span>
                          <span className="detail-value">
                            {selectedIncidentData.date} • {selectedIncidentData.time}
                          </span>
                        </div>
                      </div>

                      <div className="detail-row row-casualties">
                        <div className="detail-item">
                          <span className="detail-label">Casualties</span>
                          <span className="detail-value" style={{ fontWeight: 600 }}>
                            {getCasualtiesTotal(selectedIncidentData.casualties) > 0
                              ? `${getCasualtiesTotal(selectedIncidentData.casualties)} reported`
                              : 'None reported'}
                          </span>
                        </div>
                        <div className="detail-item">
                          <span className="detail-label">Casualty Information</span>
                          <span className="detail-value">{getCasualtiesText(selectedIncidentData.casualties)}</span>
                        </div>
                      </div>

                      <div className="detail-row row-bottom">
                        <div className="detail-item">
                          <span className="detail-label">Description</span>
                          <span className="description-text">
                            {selectedIncidentData.description || 'No description provided'}
                          </span>
                        </div>
                        <div className="detail-item verified-by-block">
                          <span className="detail-label">Verified By</span>
                          <span className="detail-value">
                            <i className="fa fa-shield-halved"></i> {selectedIncidentData.verifiedBy}
                          </span>
                        </div>
                      </div>

                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="no-incident-selected-card">
                <div className="no-incident-content">
                  <i className="fa fa-hand-pointer" style={{ fontSize: '48px', color: '#D1D5DB', marginBottom: '16px' }}></i>
                  <h3 style={{ color: '#1F2937', margin: '0 0 8px 0' }}>No Incident Selected</h3>
                  <p style={{ color: '#6B7280', margin: 0, fontSize: '0.9rem' }}>Select an incident from History to view details</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {selectedIncidentData && (
          <>
            <div className="units-card">
              <div className="units-header">
                <h3>Recommended Available Units</h3>
                <span className="units-count">{displayUnits.length} available</span>
              </div>

              <div className="units-grid">
                {displayUnits.length === 0 ? (
                  <div
                    className="empty-units"
                    style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 20px', color: '#6B7280' }}
                  >
                    <i className="fa fa-users" style={{ fontSize: '36px', color: '#D1D5DB', marginBottom: '12px', display: 'block' }}></i>
                    <p style={{ margin: 0, fontSize: '14px' }}>No teams available</p>
                    <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#9CA3AF' }}>
                      {units.length === 0
                        ? 'Create a team in the Create Team page first'
                        : unitFilterMode === 'all'
                        ? 'All teams are currently on active dispatch'
                        : 'No available team matches this incident type'}
                    </p>
                  </div>
                ) : (
                  displayUnits.map((unit) => (
                    <div
                      key={unit.id}
                      className={`unit-card ${selectedUnits.includes(unit.id) ? 'selected' : ''}`}
                      onClick={() => handleUnitToggle(unit.id)}
                      style={isAlreadyDispatched ? { cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                    >
                      <div className="unit-checkbox">
                        <input
                          type="checkbox"
                          checked={selectedUnits.includes(unit.id)}
                          disabled={isAlreadyDispatched}
                          onChange={() => {}}
                        />
                      </div>
                      <div className="unit-icon">
                        <i className="fa fa-users" style={{ fontSize: '28px' }}></i>
                      </div>
                      <div className="unit-info">
                        <div className="unit-name">{unit.name}</div>
                        <div className="unit-code-type">
                          <span className="unit-type">{unit.type}</span>
                        </div>
                        <span className="unit-capability">{unit.capability}</span>
                        <span className="unit-role" style={{ fontSize: '10px', color: '#6B7280', marginTop: '2px' }}>
                          {unit.leaderName ? `Leader: ${unit.leaderName}` : 'No leader'} • {(unit.memberIds || []).length} member
                          {(unit.memberIds || []).length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="unit-meta">
                        <span className="unit-availability available"><i className="fa fa-check-circle"></i> Available</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {(availableUnits.length > 0 || isAlreadyDispatched) && (
              <button
                className="dispatch-btn"
                onClick={() => setShowConfirm(true)}
                disabled={isAlreadyDispatched || isDispatching || selectedUnitsData.length === 0}
                style={{
                  opacity: !isAlreadyDispatched && (isDispatching || selectedUnitsData.length === 0) ? 0.6 : 1,
                  cursor: isAlreadyDispatched || isDispatching || selectedUnitsData.length === 0 ? 'not-allowed' : 'pointer',
                  ...(isAlreadyDispatched ? { background: '#16A34A', color: '#FFFFFF' } : {}),
                }}
              >
                {isAlreadyDispatched ? (
                  <>Dispatched ✓</>
                ) : (
                  <>
                    <i className="fa fa-rocket"></i>
                    {isDispatching ? 'Dispatching...' : 'Dispatch & Notify'}
                  </>
                )}
              </button>
            )}
          </>
        )}

        {/* ✅ Confirmation popup before dispatching */}
        {showConfirm && selectedIncidentData && (
          <div
            onClick={() => setShowConfirm(false)}
            onKeyDown={(e) => e.key === 'Escape' && setShowConfirm(false)}
            style={{
              position: 'fixed', inset: 0, zIndex: 9999,
              background: 'rgba(15, 27, 56, 0.6)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-dispatch-title"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: '#FFFFFF', color: '#1F2937', borderRadius: '12px',
                padding: '24px', width: '100%', maxWidth: '420px',
              }}
            >
              <h3 id="confirm-dispatch-title" style={{ margin: '0 0 12px 0' }}>Confirm dispatch</h3>
              <p style={{ margin: '0 0 8px 0' }}>
                Are you sure you want to dispatch this incident to{' '}
                <strong>{selectedUnitsData.map((u) => u.name).join(', ')}</strong>?
              </p>
              <p style={{ margin: '0 0 20px 0', fontSize: '13px', color: '#6B7280' }}>
                {getDisplayType(selectedIncidentData)} at {selectedIncidentData.location}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setShowConfirm(false)}
                  style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#1F2937', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDispatchAndNotify}
                  style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#0F1B38', color: '#FFFFFF', cursor: 'pointer' }}
                >
                  Yes, dispatch
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DispatchResponders;