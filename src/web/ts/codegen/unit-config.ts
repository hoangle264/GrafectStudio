// Minimal Unit Config bridge for showGenerateCodeModal.
// The heavy in-browser Unit Config/template generator was removed; generation is routed to C# via modal.js.

type UcDeviceType = GrafcetStudioProject.DeviceType;

function ucEnsureCylinderDeviceType(): UcDeviceType | null {
  if (typeof project === 'undefined') return null;
  project.devices = project.devices || [];
  let existing = project.devices.find(function(d) { return d && d.name === 'Cylinder'; });
  if (existing) return existing;

  const signals = (typeof GVT_CYL_SIGNALS !== 'undefined' ? GVT_CYL_SIGNALS : []).map(function(s) {
    return {
      id: s.id,
      name: s.name,
      dataType: s.dataType || 'Bool',
      varType: s.varType || 'Var',
      comment: s.comment || ''
    };
  });
  existing = { id: 'devtype-cylinder', name: 'Cylinder', signals: signals };
  project.devices.push(existing);
  return existing;
}
