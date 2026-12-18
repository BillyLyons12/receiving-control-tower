// Door rules, shared by the server (auto-assign at check-in) and the
// scheduler's door picker (the "Suggested" door).
//
//   Dry loads        -> dry doors (31-32). If both are taken, any free cold door.
//   Big cold loads   -> big doors (20-22). If all taken, the other cold doors (23-27).
//   Small cold loads -> small doors (23-27). If all taken, wait in the yard.
//   "Big" means pallets >= the big_pallets setting (15 to start).
//   Within a group, prefer a door with no truck next to it, then one neighbor,
//   then a door between two trucks. Ties go to the lowest door number.
(function (root) {
  function groupsFor(load, settings) {
    const dry = load.temp === 'DRY';
    const big = (load.pallets || 0) >= (settings.big_pallets || 15);
    if (dry) return [['dry'], ['small'], ['big']];
    if (big) return [['big'], ['small']];
    return [['small']];
  }

  function kind(door) {
    return door.zone === 'dry' ? 'dry' : door.size === 'big' ? 'big' : 'small';
  }

  // doors: [{number, in_service, zone, size}], onSite: loads with status/door.
  // Returns a door number, or null if the truck should wait in the yard.
  function pickDoor(load, doors, onSite, settings) {
    const taken = new Set(onSite.filter((l) => l.status === 'door' && l.id !== load.id).map((l) => l.door));
    const free = doors.filter((d) => d.in_service && !taken.has(d.number));
    const neighbors = (n) => (taken.has(n - 1) ? 1 : 0) + (taken.has(n + 1) ? 1 : 0);
    for (const kinds of groupsFor(load, settings)) {
      const pool = free.filter((d) => kinds.includes(kind(d)));
      if (!pool.length) continue;
      pool.sort((a, b) => neighbors(a.number) - neighbors(b.number) || a.number - b.number);
      return pool[0].number;
    }
    return null;
  }

  const api = { pickDoor, kind };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RDoors = api;
})(this);
