export function validUsername(value) {
  return typeof value === 'string' && /^[a-z0-9._-]{3,40}$/.test(value);
}

export function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 200;
}

export function publicUser(user) {
  return { id: user.id, username: user.username, displayName: user.display_name, role: user.role_id };
}
