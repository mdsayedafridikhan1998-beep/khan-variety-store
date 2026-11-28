import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  Mail,
  Phone,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  AuditLog,
  TeamInvite,
  TeamMember,
  TeamPermissionKey,
  TeamPermissions,
  TeamRoleType,
} from '../../types';
import { formatDateTime } from '../../lib/format';
import {
  ALL_PERMISSIONS_FALSE,
  ALL_PERMISSIONS_TRUE,
  PERMISSION_DEFINITIONS,
  countEnabledPermissions,
  getPresetPermissions,
  getRoleDisplayLabel,
  normalizePermissions,
} from '../../lib/permissions';
import {
  createOrUpdateTeamInvite,
  removeTeamAccess,
  toggleTeamInviteStatus,
  toggleTeamMemberActive,
  updateTeamMemberAccess,
  type ActorAuditInfo,
} from '../../lib/teamOperations';

interface AdminTeamViewProps {
  invites: TeamInvite[];
  members: TeamMember[];
  auditLogs: AuditLog[];
  actor: ActorAuditInfo;
  shopName: string;
}

type UnifiedTeamEntry = {
  key: string;
  fullName: string;
  contactType: 'email' | 'phone';
  contactValue: string;
  roleType: TeamRoleType;
  customRoleLabel?: string;
  roleLabel: string;
  permissions: TeamPermissions;
  status: 'Active' | 'Pending' | 'Disabled';
  member?: TeamMember;
  invite?: TeamInvite;
  lastActivityDate: Date | number | { toMillis: () => number } | null | undefined;
};

const PERMISSION_GROUPS: Array<
  'Catalog & Media' | 'Inventory' | 'Sales & Customers' | 'Finance & Reports' | 'Store & Alerts'
> = ['Catalog & Media', 'Inventory', 'Sales & Customers', 'Finance & Reports', 'Store & Alerts'];

export const AdminTeamView: React.FC<AdminTeamViewProps> = ({
  invites,
  members,
  auditLogs,
  actor,
  shopName,
}) => {
  const [subTab, setSubTab] = useState<'members' | 'audit'>('members');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | TeamRoleType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Active' | 'Pending' | 'Disabled'>('all');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  // Invite / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [editingInvite, setEditingInvite] = useState<TeamInvite | null>(null);
  const [fullName, setFullName] = useState('');
  const [contactType, setContactType] = useState<'email' | 'phone'>('email');
  const [contactValue, setContactValue] = useState('');
  const [roleType, setRoleType] = useState<TeamRoleType>('Staff');
  const [customRoleLabel, setCustomRoleLabel] = useState('');
  const [permissions, setPermissions] = useState<TeamPermissions>(() => getPresetPermissions('Staff'));
  const [memberActive, setMemberActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Per-member activity drawer
  const [historyEntry, setHistoryEntry] = useState<UnifiedTeamEntry | null>(null);

  // Remove confirmation modal
  const [removeTarget, setRemoveTarget] = useState<UnifiedTeamEntry | null>(null);
  const [removing, setRemoving] = useState(false);

  // Audit Log search & filter
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActorFilter, setAuditActorFilter] = useState('all');

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback((cur) => (cur === msg ? null : cur));
    }, 3600);
  };

  // Merge active/disabled TeamMembers with Pending/unaccepted TeamInvites into one scalable directory
  const unifiedEntries = useMemo<UnifiedTeamEntry[]>(() => {
    const inviteById = new Map<string, TeamInvite>();
    for (const inv of invites) {
      inviteById.set(inv.id, inv);
    }

    const handledInviteIds = new Set<string>();
    const list: UnifiedTeamEntry[] = [];

    for (const m of members) {
      if (m.inviteId) handledInviteIds.add(m.inviteId);
      const linkedInvite = m.inviteId ? inviteById.get(m.inviteId) : undefined;
      const cType: 'email' | 'phone' = m.email ? 'email' : 'phone';
      const cVal = m.email || m.phone || linkedInvite?.email || linkedInvite?.phone || '—';
      list.push({
        key: `member:${m.uid}`,
        fullName: m.fullName,
        contactType: cType,
        contactValue: cVal,
        roleType: m.roleType,
        customRoleLabel: m.customRoleLabel,
        roleLabel: getRoleDisplayLabel(m.roleType, m.customRoleLabel),
        permissions: normalizePermissions(m.permissions),
        status: m.isActive ? 'Active' : 'Disabled',
        member: m,
        invite: linkedInvite,
        lastActivityDate: m.lastActiveAt || m.updatedAt || m.createdAt,
      });
    }

    for (const inv of invites) {
      if (handledInviteIds.has(inv.id)) continue;
      if (inv.acceptedUid && members.some((m) => m.uid === inv.acceptedUid)) continue;
      const cVal = inv.contactType === 'email' ? inv.email || '—' : inv.phone || '—';
      list.push({
        key: `invite:${inv.id}`,
        fullName: inv.fullName,
        contactType: inv.contactType,
        contactValue: cVal,
        roleType: inv.roleType,
        customRoleLabel: inv.customRoleLabel,
        roleLabel: getRoleDisplayLabel(inv.roleType, inv.customRoleLabel),
        permissions: normalizePermissions(inv.permissions),
        status: inv.status === 'Disabled' ? 'Disabled' : 'Pending',
        invite: inv,
        lastActivityDate: inv.updatedAt || inv.createdAt,
      });
    }

    return list.sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [members, invites]);

  const counts = useMemo(() => {
    const active = unifiedEntries.filter((e) => e.status === 'Active').length;
    const pending = unifiedEntries.filter((e) => e.status === 'Pending').length;
    const disabled = unifiedEntries.filter((e) => e.status === 'Disabled').length;
    return {
      total: unifiedEntries.length,
      active,
      pending,
      disabled,
    };
  }, [unifiedEntries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedEntries.filter((e) => {
      if (roleFilter !== 'all' && e.roleType !== roleFilter) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (
        q &&
        !e.fullName.toLowerCase().includes(q) &&
        !e.contactValue.toLowerCase().includes(q) &&
        !e.roleLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [unifiedEntries, search, roleFilter, statusFilter]);

  const auditActors = useMemo(() => {
    const map = new Map<string, string>();
    for (const log of auditLogs) {
      if (log.actorUid && !map.has(log.actorUid)) {
        map.set(log.actorUid, `${log.actorName} (${log.actorRole})`);
      }
    }
    return Array.from(map.entries());
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditActorFilter !== 'all' && log.actorUid !== auditActorFilter) return false;
      if (
        q &&
        !log.actorName.toLowerCase().includes(q) &&
        !log.action.toLowerCase().includes(q) &&
        !log.summary.toLowerCase().includes(q) &&
        !(log.targetName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [auditLogs, auditSearch, auditActorFilter]);

  const memberHistoryLogs = useMemo(() => {
    if (!historyEntry) return [];
    const uid = historyEntry.member?.uid;
    const invId = historyEntry.invite?.id;
    return auditLogs.filter(
      (log) =>
        (uid && (log.actorUid === uid || log.targetId === uid)) ||
        (invId && log.targetId === invId)
    );
  }, [historyEntry, auditLogs]);

  const openInviteModal = () => {
    setEditingMember(null);
    setEditingInvite(null);
    setFullName('');
    setContactType('email');
    setContactValue('');
    setRoleType('Staff');
    setCustomRoleLabel('');
    setPermissions(getPresetPermissions('Staff'));
    setMemberActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: UnifiedTeamEntry) => {
    setEditingMember(entry.member || null);
    setEditingInvite(entry.invite || null);
    setFullName(entry.fullName);
    setContactType(entry.contactType);
    setContactValue(entry.contactValue === '—' ? '' : entry.contactValue);
    setRoleType(entry.roleType);
    setCustomRoleLabel(entry.customRoleLabel || '');
    setPermissions(normalizePermissions(entry.permissions));
    setMemberActive(entry.status !== 'Disabled');
    setFormError(null);
    setModalOpen(true);
  };

  const handleRoleChange = (nextRole: TeamRoleType) => {
    setRoleType(nextRole);
    if (!editingMember && !editingInvite) {
      setPermissions(getPresetPermissions(nextRole));
    }
  };

  const togglePermission = (key: TeamPermissionKey) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const handleSaveTeamAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!fullName.trim()) {
      setFormError('Full name is required.');
      return;
    }
    if (roleType === 'Custom' && !customRoleLabel.trim()) {
      setFormError('Please enter a custom role title (e.g. Cashier, Inventory Clerk).');
      return;
    }
    if (countEnabledPermissions(permissions) === 0) {
      setFormError('Select at least one permission for this team member.');
      return;
    }

    setSaving(true);
    try {
      if (editingMember) {
        await updateTeamMemberAccess({
          actor,
          member: editingMember,
          fullName,
          roleType,
          customRoleLabel,
          permissions,
          isActive: memberActive,
        });
        showToast(`Updated access & permissions for ${fullName.trim()}.`);
      } else {
        await createOrUpdateTeamInvite({
          actor,
          fullName,
          contactType,
          contactValue,
          roleType,
          customRoleLabel,
          permissions,
        });
        showToast(`Team invitation saved for ${fullName.trim()}.`);
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to save team access.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (entry: UnifiedTeamEntry) => {
    setActionBusyKey(entry.key);
    try {
      if (entry.member) {
        const nextActive = !entry.member.isActive;
        await toggleTeamMemberActive({
          actor,
          member: entry.member,
          nextActive,
        });
        showToast(
          nextActive
            ? `Re-activated Owner Panel access for ${entry.fullName}.`
            : `Immediately deactivated access for ${entry.fullName}.`
        );
      } else if (entry.invite) {
        const nextStatus = entry.invite.status === 'Disabled' ? 'Pending' : 'Disabled';
        await toggleTeamInviteStatus({
          actor,
          invite: entry.invite,
          nextStatus,
        });
        showToast(
          nextStatus === 'Disabled'
            ? `Disabled pending invite for ${entry.fullName}.`
            : `Re-enabled pending invite for ${entry.fullName}.`
        );
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not update member status.');
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await removeTeamAccess({
        actor,
        member: removeTarget.member,
        invite: removeTarget.invite,
      });
      const removedName = removeTarget.fullName;
      setRemoveTarget(null);
      if (historyEntry?.key === removeTarget.key) {
        setHistoryEntry(null);
      }
      showToast(`Removed team access for ${removedName}.`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to remove team member.');
    } finally {
      setRemoving(false);
    }
  };

  const handleCopyInviteInstructions = async (entry: UnifiedTeamEntry) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const methodText =
      entry.contactType === 'email'
        ? `Sign in with Google using your email (${entry.contactValue})`
        : `Sign in with Mobile OTP using your phone (${entry.contactValue})`;
    const text = `Hi ${entry.fullName}, you have been invited as ${entry.roleLabel} for ${shopName} on AAHAN SHOP APP.\n\n1. Open: ${appUrl}\n2. Tap "Sign In" and ${methodText}.\n3. Your Owner Panel access activates automatically with your own personal account.`;
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied activation instructions for ${entry.fullName}.`);
    } catch {
      showToast(`Share ${appUrl} — ask ${entry.fullName} to sign in with ${entry.contactValue}.`);
    }
  };

  const enabledPermissionLabels = (perms: TeamPermissions): string[] =>
    PERMISSION_DEFINITIONS.filter((d) => perms[d.key]).map((d) => d.label);

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#0F5132]" />
            <h1 className="text-2xl font-bold text-slate-900">Team Access &amp; Permissions</h1>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Invite unlimited team members with individual accounts, custom permissions, instant revocation &amp; full audit logs
          </p>
        </div>

        <button
          type="button"
          onClick={openInviteModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F5132] px-5 py-3 text-sm font-bold text-white hover:bg-[#0c4228] min-h-[48px] whitespace-nowrap shadow-sm"
        >
          <UserPlus className="w-5 h-5" />
          + Invite Team Member
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-800 hover:text-emerald-950 p-1"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Owner Authority & Activation Info Banner */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-950">
        <div className="flex items-start gap-2.5">
          <Shield className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Super Admin Authority Protected · No Shared Passwords</p>
            <p className="text-emerald-900/90 mt-0.5">
              Only the original Shop Owner ({actor.name}) can invite members, edit permissions, or revoke access.
              Invited teammates activate access automatically when signing in with their own Google or Mobile OTP account.
            </p>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="inline-flex p-1 bg-slate-100 rounded-xl">
        <button
          type="button"
          onClick={() => setSubTab('members')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            subTab === 'members' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-4 h-4" />
          Team Members &amp; Invites ({counts.total})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('audit')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            subTab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Activity className="w-4 h-4" />
          Audit Activity History ({auditLogs.length})
        </button>
      </div>

      {subTab === 'members' ? (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Total Team</p>
              <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {counts.total}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Scalable · No member cap</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Active Members</p>
              <p className="mt-1.5 text-2xl font-bold text-[#0F5132] font-mono tabular-nums">
                {counts.active}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Verified &amp; signed in</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Pending Invites</p>
              <p className="mt-1.5 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                {counts.pending}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Awaiting first sign-in</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Disabled</p>
              <p className="mt-1.5 text-2xl font-bold text-red-700 font-mono tabular-nums">
                {counts.disabled}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Panel access paused</p>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search team member by name, email, phone, or role..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as 'all' | TeamRoleType)}
                aria-label="Filter by role"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 min-h-[40px]"
              >
                <option value="all">All Roles</option>
                <option value="Manager">Manager</option>
                <option value="Staff">Staff</option>
                <option value="Custom">Custom</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'Active' | 'Pending' | 'Disabled')
                }
                aria-label="Filter by status"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 min-h-[40px]"
              >
                <option value="all">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Pending">Pending</option>
                <option value="Disabled">Disabled</option>
              </select>
            </div>
          </div>

          {/* Team List */}
          {filteredEntries.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                {unifiedEntries.length === 0
                  ? 'No team members invited yet'
                  : 'No team members match your filters'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Invite cashiers, stock clerks, or store managers using their personal Google email or mobile number.
              </p>
              {unifiedEntries.length === 0 && (
                <button
                  type="button"
                  onClick={openInviteModal}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0c4228]"
                >
                  <Plus className="w-4 h-4" />
                  Invite First Team Member
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        <th className="py-3 px-4">Member &amp; Contact</th>
                        <th className="py-3 px-4">Role</th>
                        <th className="py-3 px-4">Permissions</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Last Activity</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredEntries.map((entry) => {
                        const enabledLabels = enabledPermissionLabels(entry.permissions);
                        const isBusy = actionBusyKey === entry.key;
                        return (
                          <tr key={entry.key} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4">
                              <p className="text-sm font-semibold text-slate-900">{entry.fullName}</p>
                              <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5 font-mono">
                                {entry.contactType === 'email' ? (
                                  <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                ) : (
                                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span>{entry.contactValue}</span>
                              </p>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className="inline-flex items-center px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 font-semibold text-slate-800">
                                {entry.roleLabel}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-mono font-semibold text-slate-900">
                                {enabledLabels.length} / {PERMISSION_DEFINITIONS.length} enabled
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5 max-w-xs truncate">
                                {enabledLabels.slice(0, 3).join(', ')}
                                {enabledLabels.length > 3 ? ` +${enabledLabels.length - 3} more` : ''}
                              </p>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  entry.status === 'Active'
                                    ? 'text-[#0F5132]'
                                    : entry.status === 'Pending'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }`}
                              >
                                {entry.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-slate-500 font-mono whitespace-nowrap">
                              {entry.status === 'Pending'
                                ? `Invited ${formatDateTime(entry.lastActivityDate)}`
                                : formatDateTime(entry.lastActivityDate)}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCopyInviteInstructions(entry)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                                  title="Copy sign-in activation instructions"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(entry)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleActive(entry)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium disabled:opacity-50 ${
                                    entry.status === 'Disabled'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                  }`}
                                >
                                  {entry.status === 'Disabled' ? (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5" />
                                      Enable
                                    </>
                                  ) : (
                                    <>
                                      <UserX className="w-3.5 h-3.5" />
                                      Disable
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setHistoryEntry(entry)}
                                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                                  title="View activity history"
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRemoveTarget(entry)}
                                  className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                                  title="Remove member access"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="grid grid-cols-1 gap-3 md:hidden">
                {filteredEntries.map((entry) => {
                  const enabledLabels = enabledPermissionLabels(entry.permissions);
                  const isBusy = actionBusyKey === entry.key;
                  return (
                    <div
                      key={entry.key}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{entry.fullName}</p>
                          <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                            {entry.contactValue}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-bold shrink-0 ${
                            entry.status === 'Active'
                              ? 'text-[#0F5132]'
                              : entry.status === 'Pending'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {entry.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="font-semibold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                          {entry.roleLabel}
                        </span>
                        <span className="font-mono">
                          {enabledLabels.length}/{PERMISSION_DEFINITIONS.length} permissions
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {entry.status === 'Pending'
                          ? `Invited ${formatDateTime(entry.lastActivityDate)}`
                          : `Last active: ${formatDateTime(entry.lastActivityDate)}`}
                      </p>

                      <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(entry)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit Access
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleActive(entry)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-200 bg-amber-50 py-2 text-xs font-semibold text-amber-900"
                        >
                          {entry.status === 'Disabled' ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setHistoryEntry(entry)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-700"
                        >
                          <History className="w-3.5 h-3.5" />
                          History
                        </button>
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(entry)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 py-2 text-xs font-medium text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      ) : (
        /* Audit Activity History Tab */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search audit action, actor, order, or product..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
              />
            </div>
            <select
              value={auditActorFilter}
              onChange={(e) => setAuditActorFilter(e.target.value)}
              aria-label="Filter logs by actor"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 min-h-[42px]"
            >
              <option value="all">All Team &amp; Owner Actors</option>
              {auditActors.map(([uid, label]) => (
                <option key={uid} value={uid}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {filteredAuditLogs.length === 0 ? (
              <p className="p-10 text-center text-xs text-slate-500">
                No audit log events recorded yet. Team invitations, stock updates, product edits, and orders appear here.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredAuditLogs.map((log) => (
                  <div key={log.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{log.actorName}</span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {log.actorRole}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-[#0F5132]">
                          {log.action}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 mt-1">{log.summary}</p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invite / Edit Member Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[94vh] flex flex-col">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingMember
                    ? `Edit Team Member: ${editingMember.fullName}`
                    : editingInvite
                      ? `Update Invitation: ${editingInvite.fullName}`
                      : 'Invite Team Member'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure individual account access and all 16 granular permissions
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTeamAccess} className="p-5 sm:p-6 overflow-y-auto space-y-5">
              {formError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Rashed Khan"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Role Assignment
                  </label>
                  <select
                    value={roleType}
                    onChange={(e) => handleRoleChange(e.target.value as TeamRoleType)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  >
                    <option value="Manager">Manager (Store &amp; Stock Operations)</option>
                    <option value="Staff">Staff (POS Counter &amp; Orders)</option>
                    <option value="Custom">Custom Role</option>
                  </select>
                </div>

                {roleType === 'Custom' && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Custom Role Title <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={40}
                      value={customRoleLabel}
                      onChange={(e) => setCustomRoleLabel(e.target.value)}
                      placeholder="e.g. Evening Cashier, Inventory Supervisor, Packer"
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                    />
                  </div>
                )}

                {!editingMember && !editingInvite ? (
                  <div className="sm:col-span-2 space-y-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Individual Account Login Method <span className="text-red-600">*</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setContactType('email');
                          setContactValue('');
                        }}
                        className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 px-3 text-xs font-semibold ${
                          contactType === 'email'
                            ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132]'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <Mail className="w-4 h-4" />
                        Google / Email Account
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setContactType('phone');
                          setContactValue('');
                        }}
                        className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 px-3 text-xs font-semibold ${
                          contactType === 'phone'
                            ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132]'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <Phone className="w-4 h-4" />
                        Mobile Number (OTP)
                      </button>
                    </div>
                    <input
                      type={contactType === 'email' ? 'email' : 'tel'}
                      required
                      value={contactValue}
                      onChange={(e) => setContactValue(e.target.value)}
                      placeholder={
                        contactType === 'email'
                          ? 'member@gmail.com'
                          : '10-digit mobile number (e.g. 9876543210 or +919876543210)'
                      }
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                    />
                  </div>
                ) : (
                  <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-slate-500">Linked Account: </span>
                      <span className="font-mono font-semibold text-slate-900">{contactValue}</span>
                    </div>
                    {editingMember && (
                      <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={memberActive}
                          onChange={(e) => setMemberActive(e.target.checked)}
                          className="w-4 h-4 accent-[#0F5132]"
                        />
                        <span>Access Active (uncheck to disable immediately)</span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Granular Permissions Matrix */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Individual Permissions ({countEnabledPermissions(permissions)} /{' '}
                      {PERMISSION_DEFINITIONS.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Independently grant or deny every operation for this team member
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPermissions({ ...ALL_PERMISSIONS_TRUE })}
                      className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setPermissions(getPresetPermissions(roleType))}
                      className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Apply {roleType} Preset
                    </button>
                    <button
                      type="button"
                      onClick={() => setPermissions({ ...ALL_PERMISSIONS_FALSE })}
                      className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="space-y-4">
                  {PERMISSION_GROUPS.map((group) => {
                    const items = PERMISSION_DEFINITIONS.filter((d) => d.group === group);
                    return (
                      <div key={group} className="space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {group}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {items.map((def) => {
                            const checked = permissions[def.key] === true;
                            return (
                              <button
                                key={def.key}
                                type="button"
                                onClick={() => togglePermission(def.key)}
                                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                                  checked
                                    ? 'border-[#0F5132] bg-emerald-50/70'
                                    : 'border-slate-200 bg-white hover:bg-slate-50'
                                }`}
                              >
                                <span
                                  className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                    checked
                                      ? 'bg-[#0F5132] border-[#0F5132] text-white'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                >
                                  {checked && <Check className="w-3 h-3" />}
                                </span>
                                <span className="min-w-0">
                                  <span className="block text-xs font-semibold text-slate-900">
                                    {def.label}
                                  </span>
                                  <span className="block text-[11px] text-slate-500 mt-0.5">
                                    {def.description}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-2.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2 rounded-lg bg-[#0F5132] text-xs font-bold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[42px]"
                >
                  {saving
                    ? 'Saving...'
                    : editingMember
                      ? 'Save Member Access'
                      : editingInvite
                        ? 'Update Invitation'
                        : 'Send Team Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Per-Member Activity History Modal */}
      {historyEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Activity History: {historyEntry.fullName}
                </h3>
                <p className="text-xs text-slate-500">
                  {historyEntry.roleLabel} · {historyEntry.contactValue}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryEntry(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              {memberHistoryLogs.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No recorded activity events for this member yet.
                </p>
              ) : (
                memberHistoryLogs.map((log) => (
                  <div key={log.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F5132]">{log.action}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                    <p className="text-slate-800">{log.summary}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Remove Team Access Confirmation Modal */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2 text-slate-900">
                <AlertTriangle className="w-5 h-5 text-red-600" />
                <h3 className="text-base font-bold">Remove Team Access</h3>
              </div>
              <button
                type="button"
                disabled={removing}
                onClick={() => setRemoveTarget(null)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-600">
              <p>
                Remove <strong>{removeTarget.fullName}</strong> ({removeTarget.contactValue}) from the Owner Control Panel?
              </p>
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
                Their Owner Panel access and backend permissions will terminate immediately. Any existing customer shopping profile remains untouched.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={removing}
                  onClick={() => setRemoveTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={removing}
                  onClick={handleConfirmRemove}
                  className="px-4 py-2 rounded-lg bg-red-600 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {removing ? 'Removing...' : 'Remove Access'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
