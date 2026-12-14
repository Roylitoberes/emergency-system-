import React, { useState, useEffect, useRef } from 'react';
import { getAuth, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut } from 'firebase/auth';
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getFirestore, doc, setDoc, updateDoc, deleteDoc, getDoc, collection, getDocs,
  query, orderBy, where, onSnapshot, Timestamp,
} from 'firebase/firestore';
import { supabase } from '../supabase';
import '../css/ManageUsers.css';

const RESPONDER_ROLES = ['Responder', 'Admin', 'Driver', 'Communicator', 'Volunteer'];
const CAPABILITIES_OPTIONS = [
  'Standard First Aid', 'Basic Life Support', 'Advanced Life Support', 'Search and Rescue',
  'Medical Response', 'Emergency Transport', 'Fire Response', 'Firefighting', 'Water Rescue',
  'Vehicle Extrication', 'Hazmat Response', 'Evacuation', 'Disaster Assessment',
  'Incident Command', 'Communications',
];
const CIVIL_STATUS_OPTIONS = ['Single', 'Married', 'Separated', 'Widowed', 'Divorced'];
const CONTRACT_OPTIONS = ['Casual (6 months)'];
const CONTRACT_MONTHS = 6;

const pad2 = (n: number) => String(n).padStart(2, '0');
const toDateStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayStr = () => toDateStr(new Date());

const calcAge = (birth: string): string => {
  if (!birth) return '';
  const b = new Date(birth + 'T00:00:00');
  if (isNaN(b.getTime())) return '';
  const t = new Date();
  let age = t.getFullYear() - b.getFullYear();
  const m = t.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < b.getDate())) age--;
  return age >= 0 ? String(age) : '';
};

const addMonths = (iso: string, n: number): string => {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d.getTime())) return '';
  d.setMonth(d.getMonth() + n);
  return toDateStr(d);
};

const normName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

const PASSWORD_RULES = [
  { key: 'len',   label: 'At least 12 characters',                    test: (p: string) => p.length >= 12 },
  { key: 'upper', label: 'One uppercase letter (A–Z)',                test: (p: string) => /[A-Z]/.test(p) },
  { key: 'lower', label: 'One lowercase letter (a–z)',                test: (p: string) => /[a-z]/.test(p) },
  { key: 'num',   label: 'One number (0–9)',                          test: (p: string) => /[0-9]/.test(p) },
  { key: 'sym',   label: 'One special character (! # $ % ^ & * + =)', test: (p: string) => /[!#$%^&*+=]/.test(p) },
];

// Age must be a whole number, 18 and above (no upper limit)
const MIN_AGE = 18;
const AGE_ERROR = 'Age must be 18 and above';

// Mobile number: exactly 11 digits and must start with 09
const PHONE_REGEX = /^09\d{9}$/;
const PHONE_START_ERROR = 'Mobile number must start with 09';
const PHONE_FULL_ERROR = 'Mobile number must start with 09 and be exactly 11 digits';

// ---------- Validation rules ----------
const NAME_REGEX = /^\p{L}+(?:[ '’-]\p{L}+)*$/u;
const EMAIL_REGEX = /^[A-Za-z0-9]+(?:[._%+-][A-Za-z0-9]+)*@(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\.)+[A-Za-z]{2,}$/;

const NAME_ERROR = 'Only letters, spaces, hyphens (-) and apostrophes (\') are allowed';

// ---------- Email domain validation ----------
const ALLOWED_DOMAINS = new Set([
  'gmail.com', 'googlemail.com',
  'yahoo.com', 'yahoo.com.ph', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'pm.me',
  'aol.com', 'gmx.com', 'gmx.net', 'zoho.com',
  'yandex.com', 'mail.com',
  'cdrrmo.gov.ph', 'naga.gov.ph', 'gov.ph',
]);

const DOMAIN_TYPOS: Record<string, string> = {
  'gmil.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gmlie.com': 'gmail.com',
  'gamil.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.con': 'gmail.com',
  'gmail.comm': 'gmail.com', 'gmailcom': 'gmail.com', 'gmail.ph': 'gmail.com',
  'gmailcom.ph': 'gmail.com', 'gmail.cim': 'gmail.com', 'gmail.om': 'gmail.com',
  'gmail.ocm': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com',
  'gma.com': 'gmail.com',
  'yahoo.co': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com', 'yahoo.cm': 'yahoo.com', 'yhaoo.com': 'yahoo.com',
  'hotmai.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmial.com': 'hotmail.com',
  'hotmail.co': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outllok.com': 'outlook.com',
  'outlook.co': 'outlook.com',
  'iclod.com': 'icloud.com', 'iclould.com': 'icloud.com', 'iclou.com': 'icloud.com',
  'icloud.co': 'icloud.com',
};

const getEmailError = (raw: string): string => {
  const email = raw.trim();
  if (!email) return 'Email is required';
  if (/\s/.test(email)) return 'Email must not contain spaces';
  if (!email.includes('@')) return 'Email is missing the @ symbol (e.g. name@gmail.com)';

  const [user, ...rest] = email.split('@');
  if (rest.length > 1) return 'Email must contain only one @ symbol';
  const domain = (rest[0] || '').toLowerCase();

  if (!user) return 'Email is missing the username before @';
  if (!domain) return 'Email is missing the domain after @ (e.g. gmail.com)';
  if (!domain.includes('.')) return 'Email domain is missing a dot and extension (e.g. gmail.com)';
  if (domain.endsWith('.')) return 'Email is missing the extension after the dot (e.g. .com)';
  if (!EMAIL_REGEX.test(email)) return 'Enter a valid email address (e.g. name@gmail.com)';

  if (DOMAIN_TYPOS[domain]) {
    return `Did you mean "${DOMAIN_TYPOS[domain]}"? "${domain}" is not a valid email provider.`;
  }

  if (!ALLOWED_DOMAINS.has(domain)) {
    return `"${domain}" is not an allowed email domain. Use a valid provider (gmail.com, yahoo.com, outlook.com...) or your official institutional domain.`;
  }

  return '';
};

const FIELD_LABELS: Record<string, string> = {
  name: 'Full Name', gender: 'Gender', age: 'Age', civilStatus: 'Status',
  phone: 'Mobile Number', role: 'Role / Position', team: 'Team', capabilities: 'Capabilities',
};

const getCreatorAuth = () => {
  const existing = getApps().find((a) => a.name === 'account-creator');
  const app = existing || initializeApp(getApp().options, 'account-creator');
  return getAuth(app);
};

// Formats today's date the same way as the other dates in the table
const fmtDate = (value?: any): string => {
  if (!value) return 'N/A';
  const d = new Date(value);
  if (isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
};

interface User {
  id: string; name: string; role: string; email: string; status: 'active' | 'inactive';
  type: 'responder' | 'admin'; phone?: string; department?: string; profile?: string;
  uid?: string; station?: string; specialization?: string; badgeNumber?: string;
  userType?: 'eoc' | 'responder'; joinedDate?: string; isManagedUser?: boolean;
  isDeleted?: boolean;
  archivedDate?: string;
}

interface ResetRequest {
  id: string; email: string; status: 'pending' | 'link_sent' | 'completed' | 'dismissed';
  requestedAt: Timestamp | Date; requestedBy: string; userAgent?: string;
}

interface ProfileRequest {
  id: string; requesterUid: string; email: string; responderName: string;
  changes: Record<string, string>; previous: Record<string, string>;
  fields: string[]; reason?: string; status: 'pending' | 'approved' | 'rejected';
  requestedAt: Timestamp | Date;
}

interface ManageUsersProps {
  onEOCCreating?: (creating: boolean) => void;
  onUsersLoaded?: (users: User[]) => void;
}

const timeAgo = (value: any): string => {
  let d: Date;
  if (value?.toDate) {
    d = value.toDate();
  } else if (value instanceof Date) {
    d = value;
  } else {
    d = new Date(value);
  }
  if (isNaN(d.getTime())) return 'just now';
  const options: Intl.DateTimeFormatOptions = {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  };
  return d.toLocaleString('en-US', options);
};

const EMPTY_FORM = {
  name: '', role: '', email: '', phone: '', department: '', station: '',
  badgeNumber: '', specialization: '', profile: '', password: '', confirmPassword: '',
  firstName: '', lastName: '', team: '',
  gender: '', age: '', birthDate: '', capabilities: '', status: '',
  contractType: '', contractStart: '', contractEnd: '',
};

interface ComboFieldProps {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  required?: boolean;
  error?: string;
}

const ComboField: React.FC<ComboFieldProps> = ({ label, value, options, onChange, required = false, error = '' }) => {
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);

  const q = value.trim().toLowerCase();
  const visible = filtering && q ? options.filter(o => o.toLowerCase().includes(q)) : options;

  const pick = (o: string) => { onChange(o); setOpen(false); setFiltering(false); };

  return (
    <div className="form-group">
      <label>{label}{required && <span className="required">*</span>}</label>
      <div className="combo-wrap">
        <input
          type="text"
          className={`combo-input ${error ? 'has-error' : ''}`}
          value={value}
          placeholder={`Type or select ${label.toLowerCase()}`}
          autoComplete="off"
          required={required}
          onFocus={() => { setFiltering(false); setOpen(true); }}
          onClick={() => { if (!open) { setFiltering(false); setOpen(true); } }}
          onChange={(e) => { onChange(e.target.value); setFiltering(true); setOpen(true); }}
          onBlur={() => { setOpen(false); setFiltering(false); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setFiltering(false); } }}
        />
        {open && visible.length > 0 && (
          <ul className="combo-list" role="listbox">
            {visible.map(o => (
              <li
                key={o}
                role="option"
                aria-selected={o === value}
                className={`combo-option ${o === value ? 'selected' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}
              >
                {o}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <span className="vot-field-hint error">{error}</span>}
    </div>
  );
};

const ManageUsers: React.FC<ManageUsersProps> = ({ onEOCCreating, onUsersLoaded }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadingImage, setUploadingImage] = useState(false);

  const [resetRequests, setResetRequests] = useState<ResetRequest[]>([]);
  const [showResetRequests, setShowResetRequests] = useState(false);

  const [profileRequests, setProfileRequests] = useState<ProfileRequest[]>([]);
  const [reviewRequest, setReviewRequest] = useState<ProfileRequest | null>(null);
  const [editOriginal, setEditOriginal] = useState<Record<string, string>>({});

  const [showModal, setShowModal] = useState(false);
  const [showUserTypeModal, setShowUserTypeModal] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showPasswordRules, setShowPasswordRules] = useState(false);

  const [showResetLinkModal, setShowResetLinkModal] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<ResetRequest | null>(null);
  const [isSendingLink, setIsSendingLink] = useState(false);
  const [resetLinkError, setResetLinkError] = useState('');
  const [resetLinkSuccess, setResetLinkSuccess] = useState(false);

  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [detailsUser, setDetailsUser] = useState<User | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editData, setEditData] = useState<any>({});
  const [editPhoneError, setEditPhoneError] = useState('');
  const [editNameError, setEditNameError] = useState('');
  const [editAgeError, setEditAgeError] = useState('');

  const [selectedUserType, setSelectedUserType] = useState<'eoc' | 'responder' | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archive'>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');

  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const [actionMenu, setActionMenu] = useState<{ id: string; top: number; left: number } | null>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pwFocused, setPwFocused] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createdUser, setCreatedUser] = useState<{ name: string; email: string; password: string; role: string; userType: 'eoc' | 'responder'; } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [phoneError, setPhoneError] = useState<string>('');

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formBanner, setFormBanner] = useState<string>('');

  const [verifyStep, setVerifyStep] = useState<'idle' | 'waiting'>('idle');
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [pendingUser, setPendingUser] = useState<{
    name: string; email: string; role: string; phone: string; department: string; joinedDate: string;
  } | null>(null);
  const [verifyError, setVerifyError] = useState('');
  const [verifyInfo, setVerifyInfo] = useState('');
  const [isResending, setIsResending] = useState(false);
  const finalizingRef = useRef(false);
  const pendingRef = useRef<{
    uid: string; email: string; password: string; name: string; role: string;
    type: 'eoc' | 'responder'; userData: any; file: File | null;
  } | null>(null);

  // @ts-ignore
  const [currentPage, setCurrentPage] = useState(1);
  const usersPerPage = 10;

  const [formData, setFormData] = useState({ ...EMPTY_FORM });

  const [previewUrl, setPreviewUrl] = useState<string>('');
  useEffect(() => {
    if (!selectedFile) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  useEffect(() => {
    if (!actionMenu) return;
    const close = () => setActionMenu(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [actionMenu]);

  const clearFieldError = (key: string) =>
    setFormErrors(prev => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const updateForm = (key: keyof typeof formData, value: string) => {
    setFormData(prev => ({ ...prev, [key]: value }));
    clearFieldError(key as string);
  };

  const setField = (key: keyof typeof formData) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      updateForm(key, e.target.value);

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
    updateForm('phone', digits);
    let err = '';
    if (digits.length > 0 && !'09'.startsWith(digits.slice(0, 2))) err = PHONE_START_ERROR;
    else if (digits.length > 0 && digits.length !== 11) err = `${digits.length}/11 digits`;
    setPhoneError(err);
  };

  const handleBirthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setFormData(prev => ({ ...prev, birthDate: v, age: calcAge(v) }));
    clearFieldError('birthDate'); clearFieldError('age');
  };

  const handleContractStartChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setFormData(prev => ({ ...prev, contractStart: v, contractEnd: addMonths(v, CONTRACT_MONTHS) }));
    clearFieldError('contractStart');
  };

  const isNameTaken = (fullName: string, exceptId?: string) =>
    users.some(u => u.id !== exceptId && normName(u.name) === normName(fullName)) ||
    (!!pendingUser && normName(pendingUser.name) === normName(fullName));

  const renderError = (key: string) =>
    formErrors[key] ? <span className="vot-field-hint error">{formErrors[key]}</span> : null;

  const renderSelect = (label: string, key: keyof typeof formData, options: string[], required = true) => (
    <div className="form-group">
      <label>{label}{required && <span className="required">*</span>}</label>
      <select
        value={formData[key] as string}
        onChange={setField(key)}
        required={required}
        className={formErrors[key as string] ? 'has-error' : ''}
      >
        <option value="">Select {label.toLowerCase()}</option>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      {renderError(key as string)}
    </div>
  );

  useEffect(() => {
    loadUsersFromFirebase();
    const unsub = subscribeToResetRequests();
    const unsubProfile = subscribeToProfileRequests();
    return () => { if (unsub) unsub(); if (unsubProfile) unsubProfile(); };
  }, []);

  const logActivity = async (payload: { icon: string; tone: string; title: string; meta: string; }) => {
    try {
      const db = getFirestore();
      await setDoc(doc(collection(db, 'activity_feed')), {
        type: 'activity', icon: payload.icon, tone: payload.tone, title: payload.title, meta: payload.meta,
        time: new Date().toISOString(), createdAt: new Date().toISOString(),
      });
    } catch (err) { console.error('Failed to log activity:', err); }
  };

  const generateStrongPassword = (): string => {
    const words = ['Fire', 'Rescue', 'Brave', 'Swift', 'Strong', 'Noble', 'Wise', 'Fierce', 'Mighty', 'Valor', 'Courage', 'Honor', 'Loyal', 'Bright', 'Rapid', 'Vivid', 'Bold', 'Sure', 'True', 'Safe', 'Clear', 'Pure', 'Sun', 'Moon', 'Star', 'Sky', 'Wave', 'Tide', 'Storm', 'Thunder', 'Lightning', 'Rain', 'Wind', 'Snow', 'Flame', 'Blaze', 'Aurora', 'Phoenix', 'Eagle', 'Falcon', 'Tiger', 'Lion', 'Wolf', 'Bear', 'Naga', 'City', 'Bay', 'Island', 'Peak', 'Valley', 'Shore', 'Haven', 'Vista', 'Summit', 'Crest', 'Delta', 'Oasis', 'Polaris', 'Hope', 'Peace', 'Love', 'Joy', 'Faith', 'Grace', 'Pride', 'Victory', 'Triumph', 'Dream', 'Glory', 'Legend', 'Mystic'];
    const symbols = ['!', '#', '$', '%', '&', '*', '+', '='];
    const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
    const num = () => Math.floor(Math.random() * 10).toString();
    let w1 = pick(words), w2 = pick(words), w3 = pick(words);
    while (w2 === w1) w2 = pick(words);
    while (w3 === w1 || w3 === w2) w3 = pick(words);
    const fmt = (w: string) => { const len = Math.min(w.length, 4); return w.substring(0, len).charAt(0).toUpperCase() + w.substring(1, len).toLowerCase(); };
    let pw = fmt(w1) + num() + pick(symbols) + fmt(w2) + num() + fmt(w3);
    if (pw.length > 12) pw = pw.substring(0, 12);
    else while (pw.length < 12) pw += num();
    return PASSWORD_RULES.every(r => r.test(pw)) ? pw : generateStrongPassword();
  };

  const uploadProfileImage = async (file: File, userId: string): Promise<string | null> => {
    try {
      setUploadingImage(true);
      const ext = file.name.split('.').pop();
      const fileName = `${userId}-${Date.now()}.${ext}`;
      const filePath = `profiles/${fileName}`;
      const { error } = await supabase.storage.from('user-profiles').upload(filePath, file, { cacheControl: '3600', upsert: false });
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('user-profiles').getPublicUrl(filePath);
      return publicUrl;
    } catch (err) { return null; } finally { setUploadingImage(false); }
  };

  const handleAvatarClick = (user: User) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) await handleProfileImageUpdate(user, file);
    };
    input.click();
  };

  const handleProfileImageUpdate = async (user: User, file: File) => {
    try {
      setUploadingImage(true);
      const url = await uploadProfileImage(file, user.uid || user.id);
      if (!url) return;
      const db = getFirestore();
      await setDoc(doc(db, user.isManagedUser ? 'manage_users' : 'users', user.uid || user.id), { profile: url, updatedAt: new Date().toISOString() }, { merge: true });
      setUsers(users.map(u => u.id === user.id ? { ...u, profile: url } : u));
      await logActivity({ icon: 'image', tone: 'gold', title: 'Profile picture updated', meta: `Photo updated for ${user.name}` });
      alert('✅ Profile picture updated successfully!');
    } catch (err: any) { alert(`❌ Failed to update profile picture: ${err.message}`); } finally { setUploadingImage(false); }
  };

  const loadUsersFromFirebase = async () => {
    try {
      setLoading(true);
      const db = getFirestore();
      let snap = await getDocs(query(collection(db, 'manage_users'), orderBy('createdAt', 'desc')));
      if (snap.empty) snap = await getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc')));
      const list: User[] = [];
      snap.forEach(d => {
        const data = d.data();
        const uid = data.uid || d.id;
        list.push({
          id: uid, name: data.name || data.fullName || data.displayName || data.userName || '',
          role: data.role || '', email: data.email || '', status: data.status || 'active',
          type: data.type || 'responder', phone: data.phone || '', department: data.department || '',
          profile: data.profile || 'https://i.imgur.com/HeIi0wU.png', uid, station: data.station || '',
          specialization: data.specialization || '',
          badgeNumber: data.badgeNumber || data.responderId || '',
          userType: data.userType || 'responder',
          joinedDate: data.createdAt ? new Date(data.createdAt).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }) : 'N/A',
          isManagedUser: data.isManagedUser || false,
          isDeleted: data.isDeleted || false,
          archivedDate: fmtDate(data.archivedAt || data.updatedAt),
        });
      });
      setUsers(list);
      if (onUsersLoaded) onUsersLoaded(list);
    } catch (err) { console.error('Error loading users:', err); } finally { setLoading(false); }
  };

  const subscribeToResetRequests = () => {
    try {
      const db = getFirestore();
      const qIndexed = query(
        collection(db, 'password_reset_requests'),
        where('status', '==', 'pending'),
        orderBy('requestedAt', 'desc')
      );
      const handleSnap = (snap: any) => {
        const rows: ResetRequest[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          rows.push({
            id: d.id, email: data.email || '', status: data.status || 'pending',
            requestedAt: data.requestedAt || new Date(), requestedBy: data.requestedBy || 'responder', userAgent: data.userAgent,
          });
        });
        rows.sort((a, b) => {
          const at = (a.requestedAt as any)?.toDate?.()?.getTime?.() ?? 0;
          const bt = (b.requestedAt as any)?.toDate?.()?.getTime?.() ?? 0;
          return bt - at;
        });
        setResetRequests(rows);
        if (rows.length > 0) setShowResetRequests(true);
      };
      const handleError = (err: any) => {
        console.error('Reset-request listener error:', err);
        if (err.code === 'failed-precondition' || err.message?.includes('index')) {
          const qFallback = query(collection(db, 'password_reset_requests'), where('status', '==', 'pending'));
          onSnapshot(qFallback, handleSnap, (err2) => { console.error('Fallback listener error:', err2); });
          return;
        }
        if (err.code === 'permission-denied') {
          alert('⚠️ Cannot read reset requests (permission denied).\n\nFirestore rules are blocking the read. Make sure you published the new rules.');
        }
      };
      const unsub = onSnapshot(qIndexed, handleSnap, handleError);
      return unsub;
    } catch (err) { return null; }
  };

  const subscribeToProfileRequests = () => {
    try {
      const db = getFirestore();
      const q = query(collection(db, 'profile_update_requests'), where('status', '==', 'pending'));
      return onSnapshot(q, (snap) => {
        const rows: ProfileRequest[] = [];
        snap.forEach((d) => {
          const data: any = d.data();
          rows.push({
            id: d.id,
            requesterUid: data.requesterUid || '',
            email: data.email || '',
            responderName: data.responderName || '',
            changes: data.changes || {},
            previous: data.previous || {},
            fields: data.fields || [],
            reason: data.reason || '',
            status: data.status || 'pending',
            requestedAt: data.requestedAt || new Date(),
          });
        });
        rows.sort((a, b) => {
          const at = (a.requestedAt as any)?.toDate?.()?.getTime?.() ?? Date.now();
          const bt = (b.requestedAt as any)?.toDate?.()?.getTime?.() ?? Date.now();
          return bt - at;
        });
        setProfileRequests(rows);
        if (rows.length > 0) setShowResetRequests(true);
      }, (err) => {
        console.error('Profile-request listener error:', err);
        if (err.code === 'permission-denied') {
          alert('⚠️ Cannot read profile update requests (permission denied).\n\nMake sure the profile_update_requests rules are published.');
        }
      });
    } catch (err) { return null; }
  };

  const reviewProfileRequest = (req: ProfileRequest) => {
    const target = users.find(u => u.id === req.requesterUid || u.uid === req.requesterUid);
    if (!target) return alert('❌ Could not find this responder in the user list.');
    setShowResetRequests(false);
    openDetails(target, req);
  };

  const rejectProfileRequest = async (req: ProfileRequest): Promise<boolean> => {
    const remarks = window.prompt(
      `Reject profile update request from ${req.responderName || req.email}?\nOptional remarks for the responder:`, '');
    if (remarks === null) return false;
    try {
      await updateDoc(doc(getFirestore(), 'profile_update_requests', req.id), {
        status: 'rejected',
        adminRemarks: remarks.trim(),
        reviewedAt: Timestamp.now(),
        reviewedBy: getAuth().currentUser?.email || 'Admin',
        responderNotified: false,
      });
      await logActivity({ icon: 'user-x', tone: 'clay', title: 'Profile update rejected', meta: `Request from ${req.responderName || req.email} was rejected` });
      return true;
    } catch (err: any) { alert(`❌ Failed: ${err.message}`); return false; }
  };

  const uniqueRoles = ['all', ...new Set([...RESPONDER_ROLES, ...users.map(u => u.role).filter(Boolean)])];

  const filteredUsers = users.filter(u => {
    const s = searchTerm.toLowerCase();
    const matchSearch = u.name.toLowerCase().includes(s) || u.role.toLowerCase().includes(s) || u.email.toLowerCase().includes(s) || (u.department || '').toLowerCase().includes(s);
    const matchStatus =
      statusFilter === 'archive' ? (u.status === 'inactive' || !!u.isDeleted)
      : statusFilter === 'all' ? !u.isDeleted
      : !u.isDeleted && u.status === statusFilter;
    return matchSearch && matchStatus && (roleFilter === 'all' || u.role === roleFilter);
  });
  const totalUsers = filteredUsers.length;
  // @ts-ignore
  const totalPages = Math.ceil(totalUsers / usersPerPage);
  const idxLast = currentPage * usersPerPage;
  const idxFirst = idxLast - usersPerPage;
  const currentUsers = filteredUsers.slice(idxFirst, idxLast);

  const handleAddUserClick = () => setShowUserTypeModal(true);

  const handleUserTypeSelect = (type: 'eoc' | 'responder') => {
    setSelectedUserType(type); setShowUserTypeModal(false); setShowModal(true); setPhoneError('');
    setFormErrors({}); setFormBanner('');
    const pw = generateStrongPassword();
    const today = todayStr();
    setFormData(prev => ({
      ...prev, role: '', station: '', badgeNumber: '', specialization: '',
      password: pw, confirmPassword: pw,
      contractType: CONTRACT_OPTIONS[0], contractStart: today, contractEnd: addMonths(today, CONTRACT_MONTHS),
    }));
  };

  const closeAddModal = () => { setShowModal(false); setFormErrors({}); setFormBanner(''); };

  const validateNewUser = (): { errors: Record<string, string>; missing: string[] } => {
    const errors: Record<string, string> = {};
    const missing: string[] = [];

    const requireField = (key: keyof typeof formData, label: string): boolean => {
      if (!String(formData[key] ?? '').trim()) {
        errors[key as string] = `${label} is required`;
        missing.push(label);
        return false;
      }
      return true;
    };

    if (requireField('firstName', 'First name') && !NAME_REGEX.test(formData.firstName.trim())) errors.firstName = NAME_ERROR;
    if (requireField('lastName', 'Last name') && !NAME_REGEX.test(formData.lastName.trim())) errors.lastName = NAME_ERROR;

    // Unique name
    if (!errors.firstName && !errors.lastName && formData.firstName.trim() && formData.lastName.trim()) {
      const full = `${formData.firstName.trim()} ${formData.lastName.trim()}`;
      if (isNameTaken(full)) {
        errors.firstName = 'Name already exists';
        errors.lastName = `An employee named "${full}" already exists. Names must be unique.`;
      }
    }

    requireField('gender', 'Gender');
    if (requireField('birthDate', 'Birthdate')) {
      const age = Number(calcAge(formData.birthDate));
      if (new Date(formData.birthDate) > new Date() || isNaN(age) || age < MIN_AGE) errors.birthDate = AGE_ERROR;
    }
    requireField('status', 'Status');
    requireField('role', 'Role');
    requireField('capabilities', 'Capabilities');
    requireField('contractType', 'Contract');
    requireField('contractStart', 'Contract start date');

    if (!formData.email.trim()) {
      errors.email = 'Email is required';
      missing.push('Email');
    } else {
      const emailErr = getEmailError(formData.email);
      if (emailErr) errors.email = emailErr;
    }

    if (requireField('phone', 'Mobile number') && !PHONE_REGEX.test(formData.phone)) {
      errors.phone = PHONE_FULL_ERROR;
    }

    requireField('password', 'Password');
    if (requireField('confirmPassword', 'Confirm password') && formData.password && formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    return { errors, missing };
  };

  const scrollToFirstError = () => {
    setTimeout(() => {
      const el = document.querySelector('.modal-box .has-error, .modal-box .password-input-wrapper.has-error');
      if (el && 'scrollIntoView' in el) (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();

    const { errors, missing } = validateNewUser();
    const errorCount = Object.keys(errors).length;
    if (errorCount > 0) {
      setFormErrors(errors);
      const invalidCount = errorCount - missing.length;
      let banner = '';
      if (missing.length > 0) banner = `Please fill in all required fields: ${missing.join(', ')}.`;
      if (invalidCount > 0) banner += `${banner ? ' ' : ''}Please correct the ${invalidCount} highlighted field${invalidCount > 1 ? 's' : ''} with invalid information.`;
      setFormBanner(banner);
      scrollToFirstError();
      return;
    }
    setFormErrors({}); setFormBanner('');

    if (PASSWORD_RULES.some(r => !r.test(formData.password))) { setShowPasswordRules(true); return; }

    setIsCreating(true); if (onEOCCreating) onEOCCreating(true);
    try {
      const email = formData.email.trim().toLowerCase();
      const fullName = `${formData.firstName.trim()} ${formData.lastName.trim()}`.trim();

      // Fresh duplicate-name check against Firestore
      const dupSnap = await getDocs(query(collection(getFirestore(), 'manage_users'), where('nameLower', '==', normName(fullName))));
      if (!dupSnap.empty) {
        setFormErrors(prev => ({ ...prev, firstName: 'Name already exists', lastName: `An employee named "${fullName}" already exists.` }));
        setFormBanner('This name already exists. Names must be unique.');
        setIsCreating(false); if (onEOCCreating) onEOCCreating(false);
        return;
      }

      const creatorAuth = getCreatorAuth();
      const cred = await createUserWithEmailAndPassword(creatorAuth, email, formData.password);
      const firebaseUser = cred.user;

      await sendEmailVerification(firebaseUser);

      const userData: any = {
        uid: firebaseUser.uid, name: fullName, nameLower: normName(fullName),
        role: formData.role, email, phone: formData.phone || '', status: 'active',
        civilStatus: formData.status || '',
        createdAt: new Date().toISOString(),
        joinedDate: new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
        isManagedUser: true, requirePasswordChange: false,
        firstName: formData.firstName.trim(), lastName: formData.lastName.trim(),
        agency: 'Naga City CDRRMO',
        team: formData.team || '', gender: formData.gender || '',
        birthDate: formData.birthDate, age: calcAge(formData.birthDate),
        capabilities: formData.capabilities || '',
        contractType: formData.contractType, contractStart: formData.contractStart,
        contractEnd: addMonths(formData.contractStart, CONTRACT_MONTHS),
        department: 'Naga City CDRRMO', station: formData.team || '', specialization: '',
        type: formData.role === 'Admin' ? 'admin' : 'responder', userType: 'responder',
      };

      pendingRef.current = {
        uid: firebaseUser.uid, email, password: formData.password, name: fullName,
        role: formData.role, type: 'responder',
        userData, file: selectedFile,
      };

      finalizingRef.current = false;
      setVerifyError(''); setVerifyInfo('');
      setPendingUser({
        name: fullName, email, role: formData.role, phone: formData.phone || '',
        department: userData.department || '', joinedDate: userData.joinedDate,
      });
      setShowModal(false);
      setVerifyStep('waiting');
      setShowVerifyModal(true);
    } catch (err: any) {
      let msg = 'Failed to create user. Please try again.';
      if (err.code === 'auth/email-already-in-use') {
        msg = 'This email is already registered.';
        setFormErrors(prev => ({ ...prev, email: msg }));
      } else if (err.code === 'auth/invalid-email') {
        msg = 'Invalid email address.';
        setFormErrors(prev => ({ ...prev, email: msg }));
      } else if (err.code === 'auth/weak-password') msg = 'Password is too weak.';
      alert(`❌ ${msg}`);
      if (onEOCCreating) onEOCCreating(false);
    } finally { setIsCreating(false); }
  };

  const finalizeAccount = async () => {
    const p = pendingRef.current;
    if (!p || finalizingRef.current) return;
    finalizingRef.current = true;
    try {
      const db = getFirestore();
      const creatorAuth = getCreatorAuth();

      let profileUrl = 'https://i.imgur.com/HeIi0wU.png';
      if (p.file) { const up = await uploadProfileImage(p.file, p.uid); if (up) profileUrl = up; }

      const userData = { ...p.userData, profile: profileUrl, emailVerified: true };

      await setDoc(doc(db, 'manage_users', p.uid), userData);

      await signOut(creatorAuth);

      await logActivity({
        icon: 'user-check', tone: 'forest',
        title: 'New employee account created',
        meta: `${userData.name} (${p.role}) verified their email and was assigned to ${userData.department || 'Naga City'}`,
      });

      const newUser: User = {
        id: p.uid, name: userData.name, role: p.role, email: p.email, phone: userData.phone,
        department: userData.department, profile: profileUrl, status: 'active',
        type: userData.type, uid: p.uid, station: userData.station,
        specialization: userData.specialization, badgeNumber: userData.badgeNumber || userData.responderId,
        userType: p.type, joinedDate: userData.joinedDate, isManagedUser: true,
      };
      setUsers(prev => [newUser, ...prev]);
      setCreatedUser({ name: userData.name, email: p.email, password: p.password, role: p.role, userType: p.type });

      pendingRef.current = null;
      setPendingUser(null);
      setShowVerifyModal(false);
      setVerifyStep('idle');
      setShowSuccessModal(true);
      setFormData({ ...EMPTY_FORM });
      setSelectedFile(null); setPhoneError('');
      setFormErrors({}); setFormBanner('');
      if (onEOCCreating) onEOCCreating(false);
    } catch (err: any) {
      finalizingRef.current = false;
      setVerifyError(err.message || 'Failed to save the account. Please try again.');
      setShowVerifyModal(true);
    }
  };

  const checkVerified = async (manual = false) => {
    const u = getCreatorAuth().currentUser;
    if (!u || finalizingRef.current) return;
    try {
      await u.reload();
      if (u.emailVerified) await finalizeAccount();
      else if (manual) setVerifyError(`Not verified yet. Ask the user to open the link sent to ${pendingRef.current?.email}.`);
    } catch (err: any) {
      if (manual) setVerifyError(err.message || 'Could not check verification.');
    }
  };

  useEffect(() => {
    if (verifyStep !== 'waiting') return;
    const id = setInterval(() => { checkVerified(false); }, 4000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verifyStep]);

  const handleResendVerification = async () => {
    const u = getCreatorAuth().currentUser;
    if (!u) return;
    setIsResending(true); setVerifyError(''); setVerifyInfo('');
    try {
      await sendEmailVerification(u);
      setVerifyInfo('Verification link sent again.');
    } catch (err: any) {
      setVerifyError(err.code === 'auth/too-many-requests'
        ? 'Too many requests. Please wait a moment and try again.'
        : (err.message || 'Failed to resend.'));
    } finally { setIsResending(false); }
  };

  const cancelVerification = async () => {
    if (finalizingRef.current) return;
    const creatorAuth = getCreatorAuth();
    try { if (creatorAuth.currentUser) await creatorAuth.currentUser.delete(); } catch (e) { console.warn(e); }
    try { await signOut(creatorAuth); } catch {}
    pendingRef.current = null;
    setPendingUser(null);
    setShowVerifyModal(false);
    setVerifyStep('idle'); setVerifyError(''); setVerifyInfo('');
    if (onEOCCreating) onEOCCreating(false);
  };

  const openResetLinkModal = (request: ResetRequest) => { setSelectedRequest(request); setResetLinkError(''); setResetLinkSuccess(false); setShowResetLinkModal(true); };

  const handleSendResetLink = async () => {
    if (!selectedRequest) return;
    setIsSendingLink(true); setResetLinkError('');
    try {
      const auth = getAuth(); const db = getFirestore(); const currentUser = auth.currentUser;
      if (!currentUser) { setResetLinkError('You are not logged in.'); setIsSendingLink(false); return; }

      await sendPasswordResetEmail(auth, selectedRequest.email);

      await updateDoc(doc(db, 'password_reset_requests', selectedRequest.id), {
        status: 'link_sent',
        linkSentAt: new Date().toISOString(),
        linkSentBy: currentUser.email || currentUser.uid
      });

      await logActivity({ icon: 'key', tone: 'clay', title: 'Password reset link sent', meta: `Reset link emailed to ${selectedRequest.email} by ${currentUser.email || 'Admin'}` });
      setResetLinkSuccess(true);
      setTimeout(() => { setShowResetLinkModal(false); setSelectedRequest(null); setResetLinkSuccess(false); }, 2000);
    } catch (err: any) { setResetLinkError(err.message || 'Failed to send reset link.'); } finally { setIsSendingLink(false); }
  };

  const dismissRequest = async (request: ResetRequest) => {
    if (!window.confirm(`Dismiss reset request from ${request.email}?`)) return;
    try {
      await updateDoc(doc(getFirestore(), 'password_reset_requests', request.id), { status: 'dismissed', dismissedAt: new Date().toISOString() });
    } catch (err: any) { alert(`❌ Failed to dismiss: ${err.message}`); }
  };

  const handleToggleStatus = async (user: User) => {
    const newStatus = user.status === 'active' ? 'inactive' : 'active';
    const action = newStatus === 'inactive' ? 'deactivate' : 'activate';
    if (!window.confirm(`Are you sure you want to ${action} ${user.name}?`)) return;
    try {
      const auth = getAuth(); const db = getFirestore(); const currentUser = auth.currentUser;
      if (!currentUser) return alert('❌ You are not logged in.');
      await setDoc(doc(db, user.isManagedUser ? 'manage_users' : 'users', user.uid || user.id), { status: newStatus, updatedAt: new Date().toISOString(), updatedBy: currentUser.email || currentUser.uid }, { merge: true });
      setUsers(users.map(u => u.id === user.id ? { ...u, status: newStatus, archivedDate: fmtDate(new Date()) } : u));
      await logActivity({ icon: newStatus === 'active' ? 'user-check' : 'user-x', tone: newStatus === 'active' ? 'forest' : 'clay', title: newStatus === 'active' ? 'Account activated' : 'Account deactivated', meta: `${user.name} was ${action}d` });
      alert(`✅ User ${action}d successfully!`);
    } catch (err: any) { alert(`❌ Failed: ${err.message}`); }
  };

  const handleDeleteUser = async (user: User) => {
    if (!window.confirm(`Archive ${user.name}? The account will be moved to the Archive tab.`)) return;
    try {
      const auth = getAuth(); const db = getFirestore();
      await setDoc(doc(db, user.isManagedUser ? 'manage_users' : 'users', user.uid || user.id), {
        status: 'inactive', isDeleted: true,
        archivedAt: new Date().toISOString(), archivedBy: auth.currentUser?.email || 'Admin',
      }, { merge: true });
      setUsers(users.map(u => u.id === user.id ? { ...u, status: 'inactive', isDeleted: true, archivedDate: fmtDate(new Date()) } : u));
      await logActivity({ icon: 'user-x', tone: 'clay', title: 'Account archived', meta: `${user.name} was archived by ${auth.currentUser?.email || 'Admin'}` });
      alert(`✅ User "${user.name}" moved to Archive.`);
    } catch (err: any) { alert(`❌ Failed: ${err.message}`); }
  };

  const handleRestoreUser = async (user: User) => {
    if (!window.confirm(`Restore ${user.name}?`)) return;
    try {
      const db = getFirestore();
      await setDoc(doc(db, user.isManagedUser ? 'manage_users' : 'users', user.uid || user.id), {
        status: 'active', isDeleted: false, archivedAt: '', updatedAt: new Date().toISOString(),
      }, { merge: true });
      setUsers(users.map(u => u.id === user.id ? { ...u, status: 'active', isDeleted: false } : u));
      await logActivity({ icon: 'user-check', tone: 'forest', title: 'Account restored', meta: `${user.name} was restored from Archive` });
    } catch (err: any) { alert(`❌ Failed: ${err.message}`); }
  };

  const setEdit = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setEditData((p: any) => ({ ...p, [k]: e.target.value }));
    if (k === 'name' || k === 'firstName' || k === 'lastName') setEditNameError('');
    if (k === 'age') setEditAgeError('');
  };

  const handleEditBirthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setEditData((p: any) => ({ ...p, birthDate: v, age: calcAge(v) }));
    setEditAgeError('');
  };

  const openDetails = async (user: User, req?: ProfileRequest) => {
    setDetailsUser(user);
    setReviewRequest(req || null);
    setIsEditing(!!req);
    setEditPhoneError('');
    setEditNameError('');
    setEditAgeError('');
    setEditData({
      name: user.name, role: user.role, phone: user.phone || '', department: user.department || '',
      firstName: '', lastName: '', gender: '', age: '', birthDate: '', civilStatus: '', team: '', capabilities: '',
      contractType: '', contractStart: '', contractEnd: '',
    });
    setShowDetailsModal(true);

    try {
      const db = getFirestore();
      const snap = await getDoc(doc(db, user.isManagedUser ? 'manage_users' : 'users', user.uid || user.id));
      const d: any = snap.exists() ? snap.data() : {};
      const [fallbackFirst = '', ...rest] = (user.name || '').split(' ');
      const base = {
        firstName: d.firstName || fallbackFirst,
        lastName: d.lastName || rest.join(' '),
        gender: d.gender || '',
        birthDate: d.birthDate || '',
        age: d.birthDate ? calcAge(d.birthDate) : (d.age || ''),
        civilStatus: d.civilStatus || '',
        team: d.team || '',
        capabilities: d.capabilities || '',
        contractType: d.contractType || '', contractStart: d.contractStart || '', contractEnd: d.contractEnd || '',
      };

      setEditOriginal({
        name: user.name || '',
        gender: String(base.gender),
        age: String(base.age),
        civilStatus: String(base.civilStatus),
        phone: user.phone || '',
        role: user.role || '',
        team: String(base.team),
        capabilities: String(base.capabilities),
      });

      const applied: any = {};
      if (req) {
        Object.entries(req.changes || {}).forEach(([k, v]) => {
          if (k === 'name') {
            const [f = '', ...r] = String(v).split(' ');
            applied.firstName = f;
            applied.lastName = r.join(' ');
          } else {
            applied[k] = v;
          }
        });
      }

      setEditData((prev: any) => ({ ...prev, ...base, ...applied }));
    } catch (err) { console.error('Failed to load user details:', err); }
  };

  const closeDetails = () => {
    if (isSavingEdit) return;
    setShowDetailsModal(false); setDetailsUser(null); setIsEditing(false); setReviewRequest(null); setEditNameError(''); setEditAgeError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailsUser) return;
    const isEOC = detailsUser.userType === 'eoc';
    const name = isEOC ? (editData.name || '').trim() : `${(editData.firstName || '').trim()} ${(editData.lastName || '').trim()}`.trim();

    if (!name) return alert('❌ Name is required.');

    const namesToCheck = isEOC ? [editData.name || ''] : [editData.firstName || '', editData.lastName || ''];
    if (namesToCheck.some(n => !NAME_REGEX.test(n.trim()))) {
      setEditNameError(NAME_ERROR);
      return alert(`❌ Invalid name. ${NAME_ERROR}.`);
    }

    // Block saving if another employee already has this name
    const dupMessage = `An employee named "${name}" already exists. Names must be unique.`;
    let nameExists = isNameTaken(name, detailsUser.id);
    if (!nameExists) {
      try {
        const dupSnap = await getDocs(
          query(collection(getFirestore(), 'manage_users'), where('nameLower', '==', normName(name)))
        );
        nameExists = dupSnap.docs.some(d => (d.data().uid || d.id) !== (detailsUser.uid || detailsUser.id));
      } catch (err) { console.error('Duplicate name check failed:', err); }
    }
    if (nameExists) {
      setEditNameError(dupMessage);
      return alert(`❌ ${dupMessage} The details were not saved.`);
    }

    if (!editData.role?.trim()) return alert('❌ Role is required.');
    if (editData.phone && !/^\d{11}$/.test(editData.phone)) { setEditPhoneError('Must be exactly 11 digits'); return; }

    if (!isEOC) {
      const ageStr = String(editData.age ?? '').trim();
      if (ageStr !== '') {
        const ageNum = Number(ageStr);
        if (!/^\d+$/.test(ageStr) || !Number.isInteger(ageNum) || ageNum < MIN_AGE) {
          setEditAgeError(AGE_ERROR);
          return;
        }
      }
    }

    setIsSavingEdit(true);
    try {
      const db = getFirestore();
      const currentUser = getAuth().currentUser;

      const updates: any = {
        name,
        role: editData.role.trim(),
        phone: editData.phone || '',
        civilStatus: editData.civilStatus || '',
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.email || currentUser?.uid || 'Admin',
      };
      if (isEOC) {
        updates.department = editData.department || 'Naga City EOC';
        updates.nameLower = normName(name);
      } else {
        Object.assign(updates, {
          firstName: (editData.firstName || '').trim(), lastName: (editData.lastName || '').trim(),
          gender: editData.gender || '',
          birthDate: editData.birthDate || '',
          age: editData.age || '',
          nameLower: normName(name),
          team: editData.team || '', station: editData.team || '',
          capabilities: editData.capabilities || '',
        });
        updates.type = editData.role.trim() === 'Admin' ? 'admin' : 'responder';
      }

      await setDoc(
        doc(db, detailsUser.isManagedUser ? 'manage_users' : 'users', detailsUser.uid || detailsUser.id),
        updates, { merge: true }
      );

      const updated: User = {
        ...detailsUser, name, role: updates.role, phone: updates.phone,
        department: isEOC ? updates.department : detailsUser.department,
        station: isEOC ? detailsUser.station : updates.station,
      };
      setUsers(prev => prev.map(u => (u.id === detailsUser.id ? updated : u)));
      setDetailsUser(updated);
      setIsEditing(false);

      if (!isEOC) {
        const newVals: Record<string, string> = {
          name,
          gender: editData.gender || '',
          age: String(editData.age || ''),
          civilStatus: editData.civilStatus || '',
          phone: editData.phone || '',
          role: updates.role,
          team: editData.team || '',
          capabilities: editData.capabilities || '',
        };
        const changes: Record<string, string> = {};
        const previous: Record<string, string> = {};
        Object.keys(newVals).forEach(k => {
          if ((editOriginal[k] ?? '') !== newVals[k]) {
            changes[k] = newVals[k];
            previous[k] = editOriginal[k] ?? '';
          }
        });
        const hasChanges = Object.keys(changes).length > 0;
        const fields = Object.keys(changes).map(k => FIELD_LABELS[k] || k);
        const by = currentUser?.email || currentUser?.uid || 'Admin';

        if (reviewRequest) {
          await updateDoc(doc(db, 'profile_update_requests', reviewRequest.id), {
            status: hasChanges ? 'approved' : 'rejected',
            ...(hasChanges ? {} : { adminRemarks: 'No changes were applied.' }),
            changes, previous, fields,
            reviewedAt: Timestamp.now(),
            reviewedBy: by,
            responderNotified: false,
          });
        } else if (hasChanges) {
          await setDoc(doc(collection(db, 'profile_update_requests')), {
            requesterUid: detailsUser.uid || detailsUser.id,
            email: detailsUser.email,
            responderName: name,
            changes, previous, fields,
            reason: '',
            status: 'approved',
            requestedAt: Timestamp.now(),
            requestedBy: 'admin',
            reviewedAt: Timestamp.now(),
            reviewedBy: by,
            responderNotified: false,
          });
        }
        setReviewRequest(null);
      }

      await logActivity({ icon: 'user-check', tone: 'gold', title: 'User details updated', meta: `${name}'s details were edited by ${currentUser?.email || 'Admin'}` });
      alert('✅ User details updated!');
    } catch (err: any) {
      alert(`❌ Failed to update: ${err.message}`);
    } finally { setIsSavingEdit(false); }
  };

  const getInitials = (name: string) => (!name ? '??' : name.split(' ').length === 1 ? name.charAt(0).toUpperCase() : name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2));
  const getRoleBadgeColor = (role: string) => {
    const map: any = { 'Medical Staff': '#DBEAFE', 'Fire Responder': '#FED7AA', 'EOC Personnel': '#DDE4F8', 'Admin': '#FBE4E0', 'Responder': '#E1E9FD', 'EOC Manager': '#DDE4F8', 'EOC Supervisor': '#DDE4F8', 'EOC Coordinator': '#DDE4F8', 'EOC Dispatcher': '#DDE4F8', 'Police Officer': '#DBEAFE', 'Rescue Team': '#FED7AA', 'Volunteer': '#E1E9FD', 'Paramedic': '#DBEAFE', 'Driver': '#E1E9FD', 'Communicator': '#E1E9FD' };
    return map[role] || '#EEF1F8';
  };

  const regeneratePassword = () => {
    const pw = generateStrongPassword();
    setFormData(prev => ({ ...prev, password: pw, confirmPassword: pw }));
    clearFieldError('password'); clearFieldError('confirmPassword');
  };

  const handleCopyCredentials = () => {
    if (!createdUser) return;
    const text =
      `Name: ${createdUser.name}\n` +
      `Email: ${createdUser.email}\n` +
      `Password: ${createdUser.password}\n` +
      `Role: ${createdUser.role}`;
    navigator.clipboard.writeText(text).then(() => alert('✅ Copied!'));
  };

  const handleDownloadTicket = () => {
    if (!createdUser) return;
    const scale = 2, W = 600, H = 440;
    const canvas = document.createElement('canvas');
    canvas.width = W * scale; canvas.height = H * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(scale, scale);

    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#0B1A3E'; ctx.fillRect(0, 0, W, 90);
    ctx.fillStyle = '#3B6DF0'; ctx.fillRect(0, 90, W, 4);
    ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 22px Inter, Arial, sans-serif';
    ctx.fillText('CDRRMO Account Ticket', 30, 45);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '13px Inter, Arial, sans-serif';
    ctx.fillText('Employee Account', 30, 68);

    const rows: [string, string, boolean][] = [
      ['NAME', createdUser.name, false],
      ['EMAIL', createdUser.email, false],
      ['PASSWORD', createdUser.password, true],
      ['ROLE', createdUser.role, false],
    ];
    let y = 135;
    rows.forEach(([label, value, mono]) => {
      ctx.fillStyle = '#66708A'; ctx.font = '600 11px Inter, Arial, sans-serif';
      ctx.fillText(label, 30, y);
      ctx.fillStyle = '#0F1B3A';
      ctx.font = mono ? 'bold 18px monospace' : 'bold 17px Inter, Arial, sans-serif';
      ctx.fillText(value, 30, y + 22);
      y += 56;
    });

    ctx.strokeStyle = '#DFE4F0'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(20, 372); ctx.lineTo(W - 20, 372); ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#66708A'; ctx.font = '12px Inter, Arial, sans-serif';
    ctx.fillText('Keep this ticket private. Change your password after first login.', 30, 398);
    ctx.fillText(`Issued: ${new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' })}`, 30, 418);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${createdUser.name.replace(/[^a-z0-9]+/gi, '_')}_account_ticket.png`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  const handleCloseSuccessModal = () => { setShowSuccessModal(false); setCreatedUser(null); setSelectedUserType(null); };

  const totalUsersCount = users.filter(u => !u.isDeleted).length;
  const activeUsersCount = users.filter(u => u.status === 'active' && !u.isDeleted).length;
  const inactiveUsersCount = users.filter(u => u.status === 'inactive' || u.isDeleted).length;
  const adminUsersCount = users.filter(u => u.type === 'admin' && !u.isDeleted).length;
  const pendingResetCount = resetRequests.length;
  const pendingProfileCount = profileRequests.length;
  const pendingTotal = pendingResetCount + pendingProfileCount;

  if (loading) return <div className="manage-users"><div className="loading-container"><div className="loading-spinner"></div><p>Loading users...</p></div></div>;

  return (
    <div className="manage-users">
      <div className="users-header">
        <div className="header-left">
          <div className="header-brand"><span className="brand-label">CDRRMO</span><span className="brand-divider">|</span><span className="brand-sub">User Management</span></div>
          <p className="header-subtitle">Manage responders and administrators</p>
        </div>

        <div className="header-actions">
          {pendingTotal > 0 && (
            <div className="notif-wrap">
              <button
                type="button"
                className={`notif-btn ${showResetRequests ? 'open' : ''}`}
                onClick={() => setShowResetRequests(!showResetRequests)}
                aria-haspopup="true"
                aria-expanded={showResetRequests}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#B45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                <span className="notif-label">{pendingTotal} Request{pendingTotal > 1 ? 's' : ''}</span>
                <span className="notif-pill">Pending</span>
                <svg className="notif-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#92400E" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
                <span className="notif-badge">{pendingTotal}</span>
              </button>

              {showResetRequests && (
                <>
                  <div className="notif-backdrop" onClick={() => setShowResetRequests(false)} />
                  <div className="notif-menu" role="dialog" aria-label="Pending requests">
                    <span className="notif-arrow" />
                    <div className="notif-head">
                      <span>Pending requests</span>
                      <span className="notif-count">{pendingTotal} new</span>
                    </div>
                    <div className="notif-list">
                      {resetRequests.map(req => (
                        <div key={req.id} className="notif-item">
                          <div className="notif-avatar">{(req.email || '?').charAt(0).toUpperCase()}</div>
                          <div className="notif-info">
                            <strong className="notif-email">{req.email}</strong>
                            <small
                              className="notif-meta"
                              title={new Date((req.requestedAt as any)?.toDate?.() || req.requestedAt).toLocaleString()}
                            >
                              Password reset · {req.userAgent ? `${req.userAgent} · ` : ''}{timeAgo(req.requestedAt)}
                            </small>
                            <div className="notif-actions">
                              <button type="button" className="notif-btn-primary" onClick={() => { setShowResetRequests(false); openResetLinkModal(req); }}>Send Reset Link</button>
                              <button type="button" className="notif-btn-ghost" onClick={() => dismissRequest(req)}>Dismiss</button>
                            </div>
                          </div>
                        </div>
                      ))}

                      {profileRequests.map(req => (
                        <div key={req.id} className="notif-item">
                          <div className="notif-avatar">{(req.responderName || req.email || '?').charAt(0).toUpperCase()}</div>
                          <div className="notif-info">
                            <strong className="notif-email">{req.responderName || req.email}</strong>
                            <small
                              className="notif-meta"
                              title={new Date((req.requestedAt as any)?.toDate?.() || req.requestedAt).toLocaleString()}
                            >
                              Profile update · {req.fields.join(', ')} · {timeAgo(req.requestedAt)}
                            </small>
                            <div className="notif-actions">
                              <button type="button" className="notif-btn-primary" onClick={() => reviewProfileRequest(req)}>Review &amp; Edit</button>
                              <button type="button" className="notif-btn-ghost" onClick={() => rejectProfileRequest(req)}>Reject</button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          <button className="add-user-btn" onClick={handleAddUserClick}><span className="add-icon">+</span> Add New User</button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card"><div className="stat-icon-wrapper"><div className="stat-icon users-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></div></div><div className="stat-content"><span className="stat-number">{totalUsersCount}</span><span className="stat-label">Total Listed</span><span className="stat-sub">All registered users</span></div></div>
        <div
          className={`stat-card stat-card-btn ${statusFilter === 'archive' ? 'active' : ''}`}
          role="button"
          tabIndex={0}
          title="View archived accounts"
          onClick={() => setStatusFilter('archive')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setStatusFilter('archive'); }}
        ><div className="stat-icon-wrapper"><div className="stat-icon inactive-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="17" y1="17" x2="23" y2="17"/></svg></div></div><div className="stat-content"><span className="stat-number inactive-count">{inactiveUsersCount}</span><span className="stat-label">Archived Listed</span><span className="stat-sub">Inactive users</span></div></div>
        <div className="stat-card"><div className="stat-icon-wrapper"><div className="stat-icon admin-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></div></div><div className="stat-content"><span className="stat-number admin-count">{adminUsersCount}</span><span className="stat-label">Admin Users</span><span className="stat-sub">System administrators</span></div></div>
        <div className="stat-card"><div className="stat-icon-wrapper"><div className="stat-icon active-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div></div><div className="stat-content"><span className="stat-number active-count">{activeUsersCount}</span><span className="stat-label">Active</span><span className="stat-sub">Currently active</span></div></div>
      </div>

      <div className="table-wrapper">
        <div className="search-filter-container">
          <div className="search-filter-row">
            <div className="search-wrapper"><span className="search-icon">🔍</span><input type="text" placeholder="Search by name, role, email, or location..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="search-input" /></div>

            <div className="role-dd">
              <button
                type="button"
                className={`role-dd-btn ${roleMenuOpen ? 'open' : ''}`}
                onClick={() => setRoleMenuOpen(o => !o)}
                aria-haspopup="listbox"
                aria-expanded={roleMenuOpen}
              >
                <span>{roleFilter === 'all' ? 'All Roles' : roleFilter}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              {roleMenuOpen && (
                <>
                  <div className="role-dd-backdrop" onClick={() => setRoleMenuOpen(false)} />
                  <ul className="role-dd-list" role="listbox">
                    {uniqueRoles.map(r => (
                      <li
                        key={r}
                        role="option"
                        aria-selected={roleFilter === r}
                        className={`role-dd-option ${roleFilter === r ? 'selected' : ''}`}
                        onClick={() => { setRoleFilter(r); setRoleMenuOpen(false); }}
                      >
                        {r === 'all' ? 'All Roles' : r}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            <div className="status-filter-buttons">
              <button className={`filter-btn ${statusFilter === 'all' ? 'active' : ''}`} onClick={() => setStatusFilter('all')}>All</button>
              <button className={`filter-btn ${statusFilter === 'active' ? 'active' : ''}`} onClick={() => setStatusFilter('active')}><span className="status-dot active-dot"></span>Active</button>
              <button className={`filter-btn ${statusFilter === 'inactive' ? 'active' : ''}`} onClick={() => setStatusFilter('inactive')}><span className="status-dot inactive-dot"></span>Inactive</button>
              <button className={`filter-btn ${statusFilter === 'archive' ? 'active' : ''}`} onClick={() => setStatusFilter('archive')}>▣ Archive</button>
            </div>
          </div>
        </div>

        <div className="table-scroll-container">
          <table className="users-table">
            <thead>
              {statusFilter === 'archive' ? (
                <tr><th>USER</th><th>ROLE</th><th>LOCATION</th><th>CONTACT</th><th>DATE ARCHIVED</th><th>ACTION</th></tr>
              ) : (
                <tr><th>USER</th><th>ROLE</th><th>STATUS</th><th>LOCATION</th><th>CONTACT</th><th>JOINED</th><th>ACTION</th></tr>
              )}
            </thead>
            <tbody>
              {statusFilter !== 'archive' && pendingUser && verifyStep === 'waiting' && (
                <tr className="pending-row">
                  <td>
                    <div className="user-info">
                      <div className="user-avatar-wrapper">
                        <div className="user-avatar"><span>{getInitials(pendingUser.name)}</span></div>
                      </div>
                      <div className="user-details"><p className="user-name">{pendingUser.name}</p><p className="user-email">{pendingUser.email}</p></div>
                    </div>
                  </td>
                  <td><span className="role-badge" style={{ backgroundColor: getRoleBadgeColor(pendingUser.role) }}>{pendingUser.role || 'No Role'}</span></td>
                  <td><span className="mu-status is-pending"><span className="mu-status-dot"></span>PENDING</span></td>
                  <td><div className="location-info"><span className="location-icon">📍</span>{pendingUser.department || 'N/A'}</div></td>
                  <td><div className="contact-info"><span className="contact-icon">📞</span>{pendingUser.phone || 'N/A'}</div></td>
                  <td><div className="joined-info"><span className="joined-icon">📅</span>{pendingUser.joinedDate || 'N/A'}</div></td>
                  <td>
                    <div className="action-buttons">
                      <button type="button" className="pending-btn" title="Waiting for email verification — click to view" onClick={() => setShowVerifyModal(true)}>
                        <span className="pending-btn-dot" />Pending
                      </button>
                    </div>
                  </td>
                </tr>
              )}
              {statusFilter !== 'archive' && currentUsers.map(user => (
                <tr key={user.id}>
                  <td>
                    <div className="user-info">
                      <div className="user-avatar-wrapper">
                        <div className="user-avatar clickable-avatar" onClick={() => handleAvatarClick(user)} title="Click to change profile picture" style={{ cursor: 'pointer' }}>
                          {user.profile && user.profile !== 'https://i.imgur.com/HeIi0wU.png' ? <img src={user.profile} alt={user.name} /> : <span>{getInitials(user.name)}</span>}
                        </div>
                        {user.status === 'active' && <span className="online-indicator"></span>}
                      </div>
                      <div className="user-details"><p className="user-name">{user.name || 'Unnamed User'}</p><p className="user-email">{user.email || 'No email'}</p></div>
                    </div>
                  </td>
                  <td><span className="role-badge" style={{ backgroundColor: getRoleBadgeColor(user.role) }}>{user.role || 'No Role'}</span></td>
                  <td><span className={`mu-status ${user.status === 'active' ? 'is-active' : 'is-inactive'}`}><span className="mu-status-dot"></span>{user.status === 'active' ? 'ACTIVE' : 'INACTIVE'}</span></td>
                  <td><div className="location-info"><span className="location-icon">📍</span>{user.department || 'N/A'}</div></td>
                  <td><div className="contact-info"><span className="contact-icon">📞</span>{user.phone || 'N/A'}</div></td>
                  <td><div className="joined-info"><span className="joined-icon">📅</span>{user.joinedDate || 'N/A'}</div></td>
                  <td>
                    <div className="action-buttons">
                      <button
                        type="button"
                        className="action-btn more-btn"
                        title="Actions"
                        aria-haspopup="true"
                        aria-expanded={actionMenu?.id === user.id}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          setActionMenu(actionMenu?.id === user.id ? null : { id: user.id, top: r.bottom + 6, left: r.right });
                        }}
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {statusFilter === 'archive' && currentUsers.map(user => (
                <tr key={user.id}>
                  <td>
                    <div className="user-info">
                      <div className="user-avatar-wrapper">
                        <div className="user-avatar">
                          {user.profile && user.profile !== 'https://i.imgur.com/HeIi0wU.png' ? <img src={user.profile} alt={user.name} /> : <span>{getInitials(user.name)}</span>}
                        </div>
                      </div>
                      <div className="user-details"><p className="user-name">{user.name || 'Unnamed User'}</p><p className="user-email">{user.email || 'No email'}</p></div>
                    </div>
                  </td>
                  <td><span className="role-badge" style={{ backgroundColor: getRoleBadgeColor(user.role) }}>{user.role || 'No Role'}</span></td>
                  <td><div className="location-info"><span className="location-icon">📍</span>{user.department || 'N/A'}</div></td>
                  <td><div className="contact-info"><span className="contact-icon">📞</span>{user.phone || 'N/A'}</div></td>
                  <td><div className="joined-info"><span className="joined-icon">📅</span>{user.archivedDate || 'N/A'}</div></td>
                  <td>
                    <div className="action-buttons">
                      <button type="button" className="restore-btn" title="Restore account" onClick={() => handleRestoreUser(user)}>
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
                        Restore
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredUsers.length === 0 && (!pendingUser || statusFilter === 'archive') && <div className="empty-state"><p>{statusFilter === 'archive' ? 'No archived accounts' : 'No users found'}</p></div>}
      </div>

      {actionMenu && (() => {
        const u = users.find(x => x.id === actionMenu.id);
        if (!u) return null;
        const close = () => setActionMenu(null);
        return (
          <>
            <div className="action-menu-backdrop" onClick={close} />
            <div className="action-menu" style={{ top: actionMenu.top, left: actionMenu.left }}>
              {u.isDeleted ? (
                <button type="button" className="action-btn activate-btn" title="Restore" onClick={() => { close(); handleRestoreUser(u); }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
                </button>
              ) : (
                <>
                  <button type="button" className="action-btn view-btn" title="View / Edit details" onClick={() => { close(); openDetails(u); }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                  </button>
                  <button
                    type="button"
                    className={`action-btn status-toggle-btn ${u.status === 'active' ? 'deactivate-btn' : 'activate-btn'}`}
                    title={u.status === 'active' ? 'Deactivate' : 'Activate'}
                    onClick={() => { close(); handleToggleStatus(u); }}
                  >
                    {u.status === 'active'
                      ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>
                      : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></svg>}
                  </button>
                  <button type="button" className="action-btn delete-btn" title="Archive User" onClick={() => { close(); handleDeleteUser(u); }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                  </button>
                </>
              )}
            </div>
          </>
        );
      })()}

      {showDetailsModal && detailsUser && (() => {
        const isEOC = detailsUser.userType === 'eoc';
        const rows: [string, string][] = [
          ['Full name', detailsUser.name],
          ['Role', detailsUser.role],
          ['Email', detailsUser.email],
          ['Mobile number', detailsUser.phone || 'N/A'],
          ['Department', detailsUser.department || 'N/A'],
          ...(isEOC ? [] : [
            ['Team', editData.team || 'N/A'],
            ['Capabilities', editData.capabilities || 'N/A'],
            ['Gender', editData.gender || 'N/A'],
            ['Birthdate', editData.birthDate || 'N/A'],
            ['Contract', editData.contractType ? `${editData.contractType}: ${editData.contractStart} → ${editData.contractEnd}` : 'N/A'],
            ['Age', String(editData.age || 'N/A')],
          ] as [string, string][]),
          ['Status (civil)', editData.civilStatus || 'N/A'],
          ['Account status', detailsUser.status === 'active' ? 'Active' : 'Inactive'],
          ['Joined', detailsUser.joinedDate || 'N/A'],
        ];

        return (
          <div className="modal-overlay" onClick={closeDetails}>
            <div className="modal-box" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div className="modal-header-left">
                  <div className="modal-icon">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                  </div>
                  <div className="modal-title-section">
                    <h3>{isEditing ? 'Edit User' : 'User Details'}</h3>
                    <p>{isEditing ? 'Update the information below' : detailsUser.email}</p>
                  </div>
                </div>
                <button className="close-btn" onClick={closeDetails}>✕</button>
              </div>

              {reviewRequest && (
                <div style={{ margin: '12px 20px 0', background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: 8, padding: '10px 14px' }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#92400E' }}>
                    📝 Profile update request from {reviewRequest.responderName || reviewRequest.email}
                  </p>
                  {Object.entries(reviewRequest.changes).map(([k, v]) => (
                    <p key={k} style={{ margin: '4px 0 0', fontSize: 12.5, color: '#92400E' }}>
                      • {FIELD_LABELS[k] || k}: {reviewRequest.previous?.[k] ? `${reviewRequest.previous[k]} → ` : ''}{v}
                    </p>
                  ))}
                  {reviewRequest.reason && (
                    <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#92400E' }}>Reason: {reviewRequest.reason}</p>
                  )}
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: '#92400E' }}>
                    Requested values are pre-filled. Click “Save changes” to approve and apply them.
                  </p>
                  <button
                    type="button"
                    className="cancel-btn"
                    style={{ marginTop: 8 }}
                    onClick={async () => { if (await rejectProfileRequest(reviewRequest)) closeDetails(); }}
                  >
                    Reject request
                  </button>
                </div>
              )}

              {!isEditing ? (
                <div className="details-body">
                  <div className="details-top">
                    <div className="details-avatar">
                      {detailsUser.profile && detailsUser.profile !== 'https://i.imgur.com/HeIi0wU.png'
                        ? <img src={detailsUser.profile} alt={detailsUser.name} />
                        : <span>{getInitials(detailsUser.name)}</span>}
                    </div>
                    <div>
                      <h4 className="details-name">{detailsUser.name || 'Unnamed User'}</h4>
                      <span className="role-badge" style={{ backgroundColor: getRoleBadgeColor(detailsUser.role) }}>{detailsUser.role || 'No Role'}</span>
                    </div>
                  </div>
                  <div className="details-grid">
                    {rows.map(([label, value]) => (
                      <div key={label} className="ud-item">
                        <span className="ud-label">{label}</span>
                        <span className="ud-value">{value}</span>
                      </div>
                    ))}
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="cancel-btn" onClick={closeDetails}>Close</button>
                    <button type="button" className="save-btn" onClick={() => setIsEditing(true)}>✎ Edit details</button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveEdit} noValidate>
                  {isEOC ? (
                    <div className="form-row">
                      <div className="form-group">
                        <label>Full name<span className="required">*</span></label>
                        <input type="text" className={editNameError ? 'has-error' : ''} value={editData.name} onChange={setEdit('name')} required />
                        {editNameError && <span className="vot-field-hint error">{editNameError}</span>}
                      </div>
                      <div className="form-group">
                        <label>Department</label>
                        <input type="text" value={editData.department} onChange={setEdit('department')} />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="form-row">
                        <div className="form-group">
                          <label>First name<span className="required">*</span></label>
                          <input type="text" className={editNameError ? 'has-error' : ''} value={editData.firstName} onChange={setEdit('firstName')} required />
                        </div>
                        <div className="form-group">
                          <label>Last name<span className="required">*</span></label>
                          <input type="text" className={editNameError ? 'has-error' : ''} value={editData.lastName} onChange={setEdit('lastName')} required />
                          {editNameError && <span className="vot-field-hint error">{editNameError}</span>}
                        </div>
                      </div>
                      <div className="form-row">
                        <div className="form-group">
                          <label>Gender</label>
                          <select value={editData.gender} onChange={setEdit('gender')}>
                            <option value="">Select gender</option>
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                          </select>
                        </div>
                        <div className="form-group">
                          <label>Birthdate</label>
                          <input type="date" max={todayStr()} value={editData.birthDate} onChange={handleEditBirthChange} className={editAgeError ? 'has-error' : ''} />
                          {editAgeError && <span className="vot-field-hint error">{editAgeError}</span>}
                        </div>
                      </div>
                      <div className="form-row">
                        <div className="form-group">
                          <label>Age</label>
                          <input type="text" className="auto-field" value={editData.age} readOnly />
                          <small>Auto-computed from birthdate</small>
                        </div>
                      </div>
                      <div className="form-row">
                        <ComboField label="Capabilities" value={editData.capabilities} options={CAPABILITIES_OPTIONS} onChange={(v) => setEditData((p: any) => ({ ...p, capabilities: v }))} />
                      </div>
                    </>
                  )}

                  <div className="form-row">
                    {isEOC
                      ? <div className="form-group">
                          <label>Role<span className="required">*</span></label>
                          <input type="text" value={editData.role} onChange={setEdit('role')} required />
                        </div>
                      : <ComboField label="Role" value={editData.role} options={RESPONDER_ROLES} required onChange={(v) => setEditData((p: any) => ({ ...p, role: v }))} />}
                    <div className="form-group">
                      <label>Status</label>
                      <select value={editData.civilStatus} onChange={setEdit('civilStatus')}>
                        <option value="">Select status</option>
                        {CIVIL_STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                  </div>

                  <div className="form-row">
                    <div className="form-group">
                      <label>Email</label>
                      <input type="email" className="auto-field" value={detailsUser.email} readOnly />
                      <small>Email can't be changed here.</small>
                    </div>
                    <div className="form-group">
                      <label>Mobile number</label>
                      <input
                        type="tel" inputMode="numeric" placeholder="09XXXXXXXXX" value={editData.phone}
                        className={editPhoneError ? 'has-error' : ''}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                          setEditData((p: any) => ({ ...p, phone: digits }));
                          setEditPhoneError(digits.length > 0 && digits.length !== 11 ? `${digits.length}/11 digits` : '');
                        }}
                      />
                      {editPhoneError && <span className="vot-field-hint error">{editPhoneError}</span>}
                    </div>
                  </div>

                  <div className="modal-actions" style={{ padding: '16px 0 0' }}>
                    <button type="button" className="cancel-btn" onClick={() => (reviewRequest ? closeDetails() : setIsEditing(false))} disabled={isSavingEdit}>Cancel</button>
                    <button type="submit" className="save-btn" disabled={isSavingEdit}>{isSavingEdit ? 'Saving...' : 'Save changes'}</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        );
      })()}

      {showResetLinkModal && selectedRequest && (
        <div className="modal-overlay" onClick={() => !isSendingLink && setShowResetLinkModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg></div><div className="modal-title-section"><h3>Send Password Reset Link</h3><p>A secure, time-limited link will be emailed to this responder.</p></div></div>
              <button className="close-btn" onClick={() => !isSendingLink && setShowResetLinkModal(false)}>✕</button>
            </div>
            <div style={{ padding: '20px' }}>
              {resetLinkSuccess ? (
                <div style={{ background: '#dcfce7', color: '#15803d', padding: '16px', borderRadius: '10px', textAlign: 'center', border: '1px solid #bbf7d0' }}>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#15803d" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" strokeLinecap="round" strokeLinejoin="round"/><polyline points="22 4 12 14.01 9 11.01" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  <p style={{ marginTop: '8px', fontWeight: 600 }}>✅ Reset link sent!</p>
                  <p style={{ fontSize: '13px', marginTop: '4px' }}>Check <strong>{selectedRequest.email}</strong> (and Spam).</p>
                </div>
              ) : (
                <>
                  <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px' }}>
                    <p style={{ fontSize: '13px', color: '#92400E', margin: 0 }}>📧 A password-reset email will be sent to:</p>
                    <p style={{ fontSize: '15px', color: '#92400E', margin: '6px 0 0 0', fontWeight: 700 }}>{selectedRequest.email}</p>
                  </div>
                  <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px' }}>
                    <p style={{ fontSize: '12px', color: '#1E40AF', margin: 0, lineHeight: 1.5 }}>ℹ️ The link is <strong>time-limited</strong> and <strong>single-use</strong>. The responder will use it to set their own new password, then log in again.</p>
                  </div>
                  {resetLinkError && <div style={{ background: '#FEF2F2', color: '#DC2626', padding: '8px 12px', borderRadius: '6px', border: '1px solid #FCA5A5', fontSize: '13px', marginBottom: '12px' }}>{resetLinkError}</div>}
                  <div className="modal-actions">
                    <button type="button" className="cancel-btn" onClick={() => setShowResetLinkModal(false)} disabled={isSendingLink}>Cancel</button>
                    <button type="button" className="save-btn" onClick={handleSendResetLink} disabled={isSendingLink} style={{ background: '#3B6DF0' }}>{isSendingLink ? 'Sending...' : 'Send Reset Link'}</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {showUserTypeModal && (
        <div className="modal-overlay" onClick={() => setShowUserTypeModal(false)}>
          <div className="modal-box user-type-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header"><div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg></div><div className="modal-title-section"><h3>Add User</h3><p>Create a new employee account</p></div></div><button className="close-btn" onClick={() => setShowUserTypeModal(false)}>✕</button></div>
            <div className="user-type-options">
              <div className="user-type-option" onClick={() => handleUserTypeSelect('responder')}>
                <div className="user-type-icon responder-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg></div>
                <div className="user-type-info"><h4>Employee</h4><p>Create an account for an employee</p></div>
                <span className="user-type-arrow">→</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div className="modal-overlay" onClick={closeAddModal}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header"><div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg></div><div className="modal-title-section"><h3>Add Employee</h3></div></div><button className="close-btn" onClick={closeAddModal}>✕</button></div>
            <form onSubmit={handleAddUser} noValidate>
              {formBanner && (
                <div
                  role="alert"
                  style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}
                >
                  ⚠️ {formBanner}
                </div>
              )}

              <div className="profile-upload-section">
                <div className="profile-preview">
                  {previewUrl ? (
                    <img src={previewUrl} alt="Preview" />
                  ) : (
                    <div className="profile-placeholder">
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                    </div>
                  )}
                  {uploadingImage && <div className="upload-spinner"><div className="spinner" /></div>}
                </div>
                <label className="upload-btn" style={{ cursor: 'pointer' }}>
                  {selectedFile ? 'Change photo' : 'Upload photo (optional)'}
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => setSelectedFile(e.target.files?.[0] || null)} />
                </label>
              </div>

              <div className="credentials-section"><div className="credentials-divider">Personal information</div></div>

              <div className="responder-fields">
                <div className="form-row">
                  <div className="form-group">
                    <label>First name<span className="required">*</span></label>
                    <input type="text" placeholder="First name" value={formData.firstName} onChange={setField('firstName')} className={formErrors.firstName ? 'has-error' : ''} required />
                    {renderError('firstName')}
                  </div>
                  <div className="form-group">
                    <label>Last name<span className="required">*</span></label>
                    <input type="text" placeholder="Last name" value={formData.lastName} onChange={setField('lastName')} className={formErrors.lastName ? 'has-error' : ''} required />
                    {renderError('lastName')}
                  </div>
                </div>
                <div className="form-row">
                  {renderSelect('Gender', 'gender', ['Male', 'Female'])}
                  <div className="form-group">
                    <label>Birthdate<span className="required">*</span></label>
                    <input type="date" max={todayStr()} value={formData.birthDate} onChange={handleBirthChange} className={formErrors.birthDate ? 'has-error' : ''} required />
                    {renderError('birthDate')}
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Age</label>
                    <input type="text" className="auto-field" value={formData.age} readOnly />
                    <small>Auto-computed from birthdate</small>
                  </div>
                  {renderSelect('Status', 'status', CIVIL_STATUS_OPTIONS)}
                </div>
                <div className="form-row">
                  {renderSelect('Role', 'role', RESPONDER_ROLES)}
                  {renderSelect('Contract', 'contractType', CONTRACT_OPTIONS)}
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Contract start<span className="required">*</span></label>
                    <input type="date" value={formData.contractStart} onChange={handleContractStartChange} className={formErrors.contractStart ? 'has-error' : ''} required />
                    {renderError('contractStart')}
                  </div>
                  <div className="form-group">
                    <label>Contract end</label>
                    <input type="date" className="auto-field" value={formData.contractEnd} readOnly />
                    <small>Auto: start + {CONTRACT_MONTHS} months</small>
                  </div>
                </div>

                <div className="credentials-section"><div className="credentials-divider">Team &amp; capabilities</div></div>
                <div className="form-row">
                  <ComboField label="Capabilities" value={formData.capabilities} options={CAPABILITIES_OPTIONS} required error={formErrors.capabilities} onChange={(v) => updateForm('capabilities', v)} />
                </div>
              </div>

              <div className="credentials-section"><div className="credentials-divider">Account credentials</div></div>
              <div className="form-row">
                <div className="form-group">
                  <label>Email<span className="required">*</span></label>
                  <input type="email" placeholder="name@gmail.com" value={formData.email} onChange={setField('email')} className={formErrors.email ? 'has-error' : ''} required />
                  {renderError('email')}
                </div>
                <div className="form-group">
                  <label>Mobile number<span className="required">*</span></label>
                  <input type="tel" inputMode="numeric" placeholder="09XXXXXXXXX" value={formData.phone} onChange={handlePhoneChange} className={formErrors.phone || phoneError ? 'has-error' : ''} required />
                  {renderError('phone')}
                  {phoneError && !formErrors.phone && <span className="vot-field-hint error">{phoneError}</span>}
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Password<span className="required">*</span></label>
                  <div className={`password-input-wrapper ${formErrors.password ? 'has-error' : ''}`}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={formData.password}
                      onChange={setField('password')}
                      onFocus={() => setPwFocused(true)}
                      onBlur={() => setPwFocused(false)}
                      required
                    />
                    <button type="button" className="toggle-password" onClick={() => setShowPassword(p => !p)}>
                      {showPassword ? '🙈' : '👁️'}
                    </button>
                  </div>
                  {renderError('password')}
                </div>
                <div className="form-group">
                  <label>Confirm password<span className="required">*</span></label>
                  <div className={`password-input-wrapper ${formErrors.confirmPassword ? 'has-error' : ''}`}>
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={formData.confirmPassword}
                      onChange={setField('confirmPassword')}
                      onFocus={() => setPwFocused(true)}
                      onBlur={() => setPwFocused(false)}
                      required
                    />
                    <button type="button" className="toggle-password" onClick={() => setShowConfirmPassword(p => !p)}>
                      {showConfirmPassword ? '🙈' : '👁️'}
                    </button>
                  </div>
                  {renderError('confirmPassword')}
                </div>
              </div>

              {pwFocused && (
                <div
                  className={`pw-hint ${PASSWORD_RULES.every(r => r.test(formData.password)) ? 'ok' : ''}`}
                  role="status"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                  <span>At least 12 characters, including uppercase, lowercase, a number, and a special character.</span>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <button type="button" className="ghost-btn" onClick={regeneratePassword} style={{ fontSize: 12 }}>🔄 Regenerate password</button>
              </div>

              <div className="modal-actions">
                <button type="button" className="cancel-btn" onClick={closeAddModal} disabled={isCreating}>Cancel</button>
                <button type="submit" className="save-btn" disabled={isCreating}>{isCreating ? 'Creating...' : 'Create Employee'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showVerifyModal && pendingUser && (
        <div className="modal-overlay" onClick={() => setShowVerifyModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg></div><div className="modal-title-section"><h3>Verify Email</h3><p>A verification link was sent to {pendingUser.email}</p></div></div>
              <button className="close-btn" onClick={() => setShowVerifyModal(false)}>✕</button>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 8, padding: '14px 16px', marginBottom: 16 }}>
                <p style={{ fontSize: 13, color: '#1E40AF', margin: 0, lineHeight: 1.6 }}>
                  Ask the new employee to open the verification link sent to <strong>{pendingUser.email}</strong>.
                  The account will be finalized automatically once verified. You can close this popup — a PENDING row will remain in the table.
                </p>
              </div>
              {verifyError && <div style={{ background: '#FEF2F2', color: '#DC2626', padding: '8px 12px', borderRadius: 6, border: '1px solid #FCA5A5', fontSize: 13, marginBottom: 12 }}>{verifyError}</div>}
              {verifyInfo && <div style={{ background: '#F0FDF4', color: '#15803D', padding: '8px 12px', borderRadius: 6, border: '1px solid #BBF7D0', fontSize: 13, marginBottom: 12 }}>{verifyInfo}</div>}
              <div className="modal-actions">
                <button type="button" className="cancel-btn" onClick={cancelVerification} disabled={isResending}>Cancel</button>
                <button type="button" className="ghost-btn" onClick={handleResendVerification} disabled={isResending}>{isResending ? 'Resending...' : 'Resend link'}</button>
                <button type="button" className="save-btn" onClick={() => checkVerified(true)}>I&apos;ve verified</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSuccessModal && createdUser && (
        <div className="modal-overlay" onClick={handleCloseSuccessModal}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
            <div className="modal-header">
              <div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div><div className="modal-title-section"><h3>Account Created</h3><p>The employee can now log in</p></div></div>
              <button className="close-btn" onClick={handleCloseSuccessModal}>✕</button>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 8, padding: '14px 16px', marginBottom: 16 }}>
                <p style={{ fontSize: 13, color: '#15803D', margin: 0, fontWeight: 600 }}>✅ Account created successfully!</p>
                <p style={{ fontSize: 12.5, color: '#15803D', margin: '4px 0 0' }}>Share these credentials with the employee. They should change their password after first login.</p>
              </div>
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: 16 }}>
                <div style={{ marginBottom: 10 }}><span style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>NAME</span><p style={{ margin: '2px 0 0', fontWeight: 600 }}>{createdUser.name}</p></div>
                <div style={{ marginBottom: 10 }}><span style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>EMAIL</span><p style={{ margin: '2px 0 0', fontWeight: 600 }}>{createdUser.email}</p></div>
                <div style={{ marginBottom: 10 }}><span style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>PASSWORD</span><p style={{ margin: '2px 0 0', fontWeight: 600, fontFamily: 'monospace' }}>{createdUser.password}</p></div>
                <div><span style={{ fontSize: 11, fontWeight: 600, color: '#64748B' }}>ROLE</span><p style={{ margin: '2px 0 0', fontWeight: 600 }}>{createdUser.role}</p></div>
              </div>
              <div className="modal-actions" style={{ paddingTop: 16 }}>
                <button type="button" className="cancel-btn" onClick={handleDownloadTicket}>Download ticket</button>
                <button type="button" className="ghost-btn" onClick={handleCopyCredentials}>Copy credentials</button>
                <button type="button" className="save-btn" onClick={handleCloseSuccessModal}>Done</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showPasswordRules && (
        <div className="modal-overlay" onClick={() => setShowPasswordRules(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="modal-header"><div className="modal-header-left"><div className="modal-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div><div className="modal-title-section"><h3>Password Requirements</h3></div></div><button className="close-btn" onClick={() => setShowPasswordRules(false)}>✕</button></div>
            <div style={{ padding: 20 }}>
              <div className="pw-hint">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                <span>At least 12 characters, including uppercase, lowercase, a number, and a special character.</span>
              </div>
              <div className="modal-actions" style={{ paddingTop: 16 }}>
                <button type="button" className="save-btn" onClick={() => setShowPasswordRules(false)}>OK</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ManageUsers;