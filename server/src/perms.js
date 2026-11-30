// Permission bits for community roles.
export const P = {
  ADMINISTRATOR: 1 << 0,
  MANAGE_COMMUNITY: 1 << 1,
  MANAGE_CHANNELS: 1 << 2,
  MANAGE_ROLES: 1 << 3,
  KICK_MEMBERS: 1 << 4,
  BAN_MEMBERS: 1 << 5,
  CREATE_INVITE: 1 << 6,
  CHANGE_NICKNAME: 1 << 7,
  MANAGE_NICKNAMES: 1 << 8,
  SEND_MESSAGES: 1 << 9,
  ATTACH_FILES: 1 << 10,
  ADD_REACTIONS: 1 << 11,
  MENTION_EVERYONE: 1 << 12,
  MANAGE_MESSAGES: 1 << 13,
  CONNECT: 1 << 14,
  SPEAK: 1 << 15,
  VIDEO: 1 << 16,
  VIEW_CHANNELS: 1 << 17,
};
export const ALL_PERMS = Object.values(P).reduce((a, b) => a | b, 0);
export const DEFAULT_PERMS =
  P.CREATE_INVITE | P.CHANGE_NICKNAME | P.SEND_MESSAGES | P.ATTACH_FILES | P.ADD_REACTIONS |
  P.CONNECT | P.SPEAK | P.VIDEO | P.VIEW_CHANNELS;

// Shown in the role editor; the client fetches this from /api/meta.
export const PERM_INFO = [
  { key: 'ADMINISTRATOR', group: 'General', label: 'Administrator', desc: 'Every permission. Give this out carefully.' },
  { key: 'MANAGE_COMMUNITY', group: 'General', label: 'Manage community', desc: 'Change the name, icon and settings.' },
  { key: 'MANAGE_CHANNELS', group: 'General', label: 'Manage channels', desc: 'Create, edit and delete channels.' },
  { key: 'MANAGE_ROLES', group: 'General', label: 'Manage roles', desc: 'Create roles and assign roles below their own.' },
  { key: 'VIEW_CHANNELS', group: 'General', label: 'View channels', desc: 'See channels and read messages.' },
  { key: 'CREATE_INVITE', group: 'Members', label: 'Create invites', desc: 'Invite new people.' },
  { key: 'CHANGE_NICKNAME', group: 'Members', label: 'Change nickname', desc: 'Change their own nickname.' },
  { key: 'MANAGE_NICKNAMES', group: 'Members', label: 'Manage nicknames', desc: "Change other members' nicknames." },
  { key: 'KICK_MEMBERS', group: 'Members', label: 'Kick members', desc: 'Remove members; they can rejoin with an invite.' },
  { key: 'BAN_MEMBERS', group: 'Members', label: 'Ban members', desc: 'Remove members permanently.' },
  { key: 'SEND_MESSAGES', group: 'Text', label: 'Send messages', desc: 'Post in text channels.' },
  { key: 'ATTACH_FILES', group: 'Text', label: 'Attach files', desc: 'Upload images, video and files.' },
  { key: 'ADD_REACTIONS', group: 'Text', label: 'Add reactions', desc: 'React to messages.' },
  { key: 'MENTION_EVERYONE', group: 'Text', label: 'Mention @everyone', desc: 'Notify every member at once.' },
  { key: 'MANAGE_MESSAGES', group: 'Text', label: 'Manage messages', desc: "Delete or pin other people's messages." },
  { key: 'CONNECT', group: 'Voice', label: 'Connect', desc: 'Join voice channels.' },
  { key: 'SPEAK', group: 'Voice', label: 'Speak', desc: 'Talk in voice channels.' },
  { key: 'VIDEO', group: 'Voice', label: 'Video', desc: 'Share camera or screen.' },
];
