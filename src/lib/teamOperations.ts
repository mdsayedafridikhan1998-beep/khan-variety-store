import type { User } from 'firebase/auth';
import {
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  TeamInvite,
  TeamMember,
  TeamPermissions,
  TeamRoleType,
} from '../types';
import { OperationType, handleFirestoreError } from './firestoreError';
import { generateDocumentId } from './format';
import {
  buildInviteId,
  getRoleDisplayLabel,
  normalizePermissions,
} from './permissions';

export interface ActorAuditInfo {
  uid: string;
  name: string;
  roleLabel: string;
}

export async function recordAuditLog(params: {
  actor: ActorAuditInfo;
  action: string;
  summary: string;
  targetId?: string;
  targetName?: string;
}): Promise<void> {
  const { actor, action, summary, targetId, targetName } = params;
  if (!actor.uid) return;
  const logId = generateDocumentId('log');
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      action: action.trim().slice(0, 60),
      summary: summary.trim().slice(0, 300),
      actorUid: actor.uid,
      actorName: (actor.name || 'Owner').trim().slice(0, 100),
      actorRole: (actor.roleLabel || 'Owner').trim().slice(0, 50),
      ...(targetId ? { targetId: targetId.slice(0, 160) } : {}),
      ...(targetName ? { targetName: targetName.slice(0, 120) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Audit log recording should never break the primary business action
  }
}

export async function touchMemberLastActive(uid: string): Promise<void> {
  if (!uid) return;
  try {
    await updateDoc(doc(db, 'teamMembers', uid), {
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore if user is Super Admin (no teamMembers doc) or already revoked
  }
}

/**
 * Checks whether a newly signed-in verified user has a Pending email or phone invite
 * and atomically activates their TeamMember record + marks the invite Accepted.
 */
export async function checkAndActivatePendingInvite(
  user: User
): Promise<TeamMember | null> {
  const candidateIds: string[] = [];
  if (user.emailVerified && user.email) {
    candidateIds.push(buildInviteId('email', user.email).inviteId);
  }
  if (user.phoneNumber) {
    candidateIds.push(buildInviteId('phone', user.phoneNumber).inviteId);
  }
  if (candidateIds.length === 0) return null;

  for (const inviteId of candidateIds) {
    try {
      const inviteSnap = await getDoc(doc(db, 'teamInvites', inviteId));
      if (!inviteSnap.exists()) continue;
      const invite = inviteSnap.data() as TeamInvite;
      if (invite.status !== 'Pending') continue;

      const memberDoc: Record<string, unknown> = {
        uid: user.uid,
        inviteId: invite.id,
        fullName: invite.fullName.trim().slice(0, 100),
        ...(user.email ? { email: user.email.toLowerCase().slice(0, 150) } : invite.email ? { email: invite.email } : {}),
        ...(user.phoneNumber ? { phone: user.phoneNumber.slice(0, 24) } : invite.phone ? { phone: invite.phone } : {}),
        roleType: invite.roleType,
        ...(invite.customRoleLabel ? { customRoleLabel: invite.customRoleLabel.slice(0, 40) } : {}),
        permissions: normalizePermissions(invite.permissions),
        isActive: true,
        invitedBy: invite.invitedBy,
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'teamMembers', user.uid), memberDoc);
      batch.update(doc(db, 'teamInvites', invite.id), {
        status: 'Accepted',
        acceptedUid: user.uid,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateDocumentId('log');
      const roleLabel = getRoleDisplayLabel(invite.roleType, invite.customRoleLabel);
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        action: 'TEAM_INVITE_ACTIVATED',
        summary: `${invite.fullName} activated ${roleLabel} access via ${invite.contactType === 'email' ? 'Google/Email' : 'Mobile OTP'}`,
        actorUid: user.uid,
        actorName: invite.fullName.trim().slice(0, 100),
        actorRole: roleLabel.slice(0, 50),
        targetId: user.uid,
        targetName: invite.fullName.trim().slice(0, 120),
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      // Ensure basic user profile exists so staff aren't blocked by customer onboarding modal
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          fullName: invite.fullName.trim().slice(0, 100),
          mobile: (user.phoneNumber || invite.phone || '0000000000').slice(0, 20),
          email: (user.email || invite.email || '').slice(0, 150),
          role: 'customer',
          isBlocked: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const freshMember = await getDoc(doc(db, 'teamMembers', user.uid));
      return freshMember.exists() ? (freshMember.data() as TeamMember) : null;
    } catch {
      // Continue checking remaining invite candidates if any
    }
  }
  return null;
}

export async function createOrUpdateTeamInvite(params: {
  actor: ActorAuditInfo;
  fullName: string;
  contactType: 'email' | 'phone';
  contactValue: string;
  roleType: TeamRoleType;
  customRoleLabel?: string;
  permissions: TeamPermissions;
}): Promise<string> {
  const { actor, fullName, contactType, contactValue, roleType, customRoleLabel, permissions } = params;
  const cleanName = fullName.trim().slice(0, 100);
  if (!cleanName) throw new Error('Full name is required.');

  if (contactType === 'email') {
    const trimmed = contactValue.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new Error('Please enter a valid email address.');
    }
    if (trimmed === 'mdsayedafridikhan1998@gmail.com') {
      throw new Error('The primary Super Admin account already has full authority.');
    }
  } else {
    const digits = contactValue.replace(/\D/g, '');
    if (digits.length < 10) {
      throw new Error('Please enter a valid 10-digit or E.164 mobile number.');
    }
  }

  const { inviteId, normalizedContact } = buildInviteId(contactType, contactValue);
  if (!/^(email|phone):[a-zA-Z0-9_.+\-@]+$/.test(inviteId)) {
    throw new Error('Contact format contains unsupported characters.');
  }

  const cleanCustomLabel = roleType === 'Custom' ? (customRoleLabel || '').trim().slice(0, 40) : '';
  if (roleType === 'Custom' && !cleanCustomLabel) {
    throw new Error('Please specify a custom role name.');
  }

  const normalizedPerms = normalizePermissions(permissions);
  const roleLabel = getRoleDisplayLabel(roleType, cleanCustomLabel);

  try {
    const inviteRef = doc(db, 'teamInvites', inviteId);
    const existingSnap = await getDoc(inviteRef);
    const batch = writeBatch(db);

    if (existingSnap.exists()) {
      const existing = existingSnap.data() as TeamInvite;
      if (existing.status === 'Accepted' && existing.acceptedUid) {
        // Update linked active teamMember directly as well
        batch.update(doc(db, 'teamMembers', existing.acceptedUid), {
          fullName: cleanName,
          roleType,
          ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : { customRoleLabel: deleteField() }),
          permissions: normalizedPerms,
          isActive: true,
          updatedAt: serverTimestamp(),
        });
        batch.update(inviteRef, {
          fullName: cleanName,
          roleType,
          ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : { customRoleLabel: deleteField() }),
          permissions: normalizedPerms,
          status: 'Accepted',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(inviteRef, {
          fullName: cleanName,
          roleType,
          ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : { customRoleLabel: deleteField() }),
          permissions: normalizedPerms,
          status: 'Pending',
          acceptedUid: deleteField(),
          acceptedAt: deleteField(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      batch.set(inviteRef, {
        id: inviteId,
        fullName: cleanName,
        contactType,
        ...(contactType === 'email' ? { email: normalizedContact } : { phone: normalizedContact }),
        roleType,
        ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : {}),
        permissions: normalizedPerms,
        status: 'Pending',
        invitedBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const logId = generateDocumentId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      action: 'TEAM_INVITE_SAVED',
      summary: `${existingSnap.exists() ? 'Updated invite' : 'Invited'} ${cleanName} (${normalizedContact}) as ${roleLabel}`,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 100),
      actorRole: actor.roleLabel.slice(0, 50),
      targetId: inviteId,
      targetName: cleanName.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `teamInvites/${inviteId}`);
  }
}

export async function updateTeamMemberAccess(params: {
  actor: ActorAuditInfo;
  member: TeamMember;
  fullName: string;
  roleType: TeamRoleType;
  customRoleLabel?: string;
  permissions: TeamPermissions;
  isActive: boolean;
}): Promise<void> {
  const { actor, member, fullName, roleType, customRoleLabel, permissions, isActive } = params;
  const cleanName = fullName.trim().slice(0, 100);
  if (!cleanName) throw new Error('Full name is required.');
  const cleanCustomLabel = roleType === 'Custom' ? (customRoleLabel || '').trim().slice(0, 40) : '';
  if (roleType === 'Custom' && !cleanCustomLabel) {
    throw new Error('Please specify a custom role name.');
  }

  const normalizedPerms = normalizePermissions(permissions);
  const roleLabel = getRoleDisplayLabel(roleType, cleanCustomLabel);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teamMembers', member.uid), {
      fullName: cleanName,
      roleType,
      ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : { customRoleLabel: deleteField() }),
      permissions: normalizedPerms,
      isActive,
      updatedAt: serverTimestamp(),
    });

    if (member.inviteId) {
      const invRef = doc(db, 'teamInvites', member.inviteId);
      const invSnap = await getDoc(invRef);
      if (invSnap.exists()) {
        batch.update(invRef, {
          fullName: cleanName,
          roleType,
          ...(cleanCustomLabel ? { customRoleLabel: cleanCustomLabel } : { customRoleLabel: deleteField() }),
          permissions: normalizedPerms,
          status: isActive ? 'Accepted' : 'Disabled',
          updatedAt: serverTimestamp(),
        });
      }
    }

    const logId = generateDocumentId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      action: 'TEAM_MEMBER_UPDATED',
      summary: `Updated ${cleanName}: role ${roleLabel}, status ${isActive ? 'Active' : 'Disabled'}`,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 100),
      actorRole: actor.roleLabel.slice(0, 50),
      targetId: member.uid,
      targetName: cleanName.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `teamMembers/${member.uid}`);
  }
}

export async function toggleTeamMemberActive(params: {
  actor: ActorAuditInfo;
  member: TeamMember;
  nextActive: boolean;
}): Promise<void> {
  const { actor, member, nextActive } = params;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teamMembers', member.uid), {
      isActive: nextActive,
      updatedAt: serverTimestamp(),
    });

    if (member.inviteId) {
      const invRef = doc(db, 'teamInvites', member.inviteId);
      const invSnap = await getDoc(invRef);
      if (invSnap.exists()) {
        batch.update(invRef, {
          status: nextActive ? 'Accepted' : 'Disabled',
          updatedAt: serverTimestamp(),
        });
      }
    }

    const logId = generateDocumentId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      action: nextActive ? 'TEAM_ACCESS_ENABLED' : 'TEAM_ACCESS_DISABLED',
      summary: `${nextActive ? 'Activated' : 'Deactivated'} team access for ${member.fullName}`,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 100),
      actorRole: actor.roleLabel.slice(0, 50),
      targetId: member.uid,
      targetName: member.fullName.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `teamMembers/${member.uid}`);
  }
}

export async function toggleTeamInviteStatus(params: {
  actor: ActorAuditInfo;
  invite: TeamInvite;
  nextStatus: 'Pending' | 'Disabled';
}): Promise<void> {
  const { actor, invite, nextStatus } = params;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teamInvites', invite.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    const logId = generateDocumentId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      action: nextStatus === 'Disabled' ? 'TEAM_INVITE_DISABLED' : 'TEAM_INVITE_ENABLED',
      summary: `Set invite for ${invite.fullName} to ${nextStatus}`,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 100),
      actorRole: actor.roleLabel.slice(0, 50),
      targetId: invite.id,
      targetName: invite.fullName.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `teamInvites/${invite.id}`);
  }
}

export async function removeTeamAccess(params: {
  actor: ActorAuditInfo;
  member?: TeamMember;
  invite?: TeamInvite;
}): Promise<void> {
  const { actor, member, invite } = params;
  const targetName = member?.fullName || invite?.fullName || 'Team Member';
  const targetId = member?.uid || invite?.id || '';
  const inviteId = member?.inviteId || invite?.id;
  const memberUid = member?.uid || invite?.acceptedUid;

  try {
    const batch = writeBatch(db);
    if (memberUid) {
      batch.delete(doc(db, 'teamMembers', memberUid));
    }
    if (inviteId) {
      batch.delete(doc(db, 'teamInvites', inviteId));
    }

    const logId = generateDocumentId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      action: 'TEAM_ACCESS_REMOVED',
      summary: `Permanently removed team access for ${targetName}`,
      actorUid: actor.uid,
      actorName: actor.name.slice(0, 100),
      actorRole: actor.roleLabel.slice(0, 50),
      targetId,
      targetName: targetName.slice(0, 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, memberUid ? `teamMembers/${memberUid}` : `teamInvites/${inviteId}`);
  }
}
