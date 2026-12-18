(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SaintPatrickOfficers = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const roles = ["Knight Commander", "Priest", "Senior Warden", "Junior Warden", "Registrar", "Master of Ceremonies", "Deacon", "Sentinel"];
  const normalize = value => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const fullName = member => [member.firstName, member.lastName].filter(Boolean).join(" ");
  const keyFor = (lodge, role) => JSON.stringify([normalize(lodge), role]);
  const initialNames = ["Dimitrios Skiadopoulos", "Anastasios Albanis", "Spyridon Doukas"];
  function resolve(assignments, members, lodge, role) {
    const saved = assignments?.[keyFor(lodge, role)];
    if (saved) {
      const member = members.find(entry => entry.id === saved.memberId);
      if (member) return { memberId: member.id, name: fullName(member), status: "registered" };
      if (saved.memberId) {
        const matches = saved.name ? members.filter(entry => normalize(fullName(entry)) === normalize(saved.name)) : [];
        if (matches.length === 1) return { memberId: matches[0].id, name: fullName(matches[0]), status: "registered" };
        return { memberId: "", name: saved.name || "Member removed from register", status: "missing" };
      }
      return { memberId: "", name: "", status: "vacant" };
    }
    const name = normalize(lodge) === "athenian shamrock lodge" ? initialNames[roles.indexOf(role)] || "" : "";
    const matches = name ? members.filter(entry => normalize(fullName(entry)) === normalize(name)) : [];
    if (matches.length === 1) return { memberId: matches[0].id, name: fullName(matches[0]), status: "registered" };
    return { memberId: "", name, status: name ? "pending" : "vacant" };
  }
  function assign(assignments, members, lodge, role, memberId, now) {
    if (!roles.includes(role) || !normalize(lodge)) throw new Error("Choose a Lodge and office.");
    const member = members.find(entry => entry.id === memberId);
    if (memberId && !member) throw new Error("This member is no longer in the register. Choose another member.");
    return { ...assignments, [keyFor(lodge, role)]: { lodge, role, memberId: memberId || "", name: member ? fullName(member) : "", updatedAt: now } };
  }
  // Merge each office independently, including explicit vacancies. An old device
  // without this feature must never erase the assignments on another device.
  function merge(remote = {}, local = {}) {
    const result = { ...remote };
    for (const [key, value] of Object.entries(local)) {
      if (!result[key] || Number(value.updatedAt || 0) > Number(result[key].updatedAt || 0)) result[key] = value;
    }
    return result;
  }
  return { roles, normalize, keyFor, resolve, assign, merge };
});
