function round(n, d) {
  const f = Math.pow(10, d === undefined ? 2 : d);
  return Math.round((Number(n) || 0) * f) / f;
}

function calculate(input) {
  const items = (input.items || []).map((i) => {
    const qty = Number(i.quantity) || 0;
    const watt = Number(i.wattage) || 0;
    const hours = Number(i.usage_hours_per_day) || 0;
    return {
      appliance_name: i.appliance_name,
      quantity: qty,
      wattage: watt,
      usage_hours_per_day: hours,
      total_watt: round(qty * watt),
      daily_wh: round(qty * watt * hours)
    };
  });

  const sun = Number(input.peak_sun_hours) || 4.5;
  const eff = Number(input.system_efficiency) || 0.8;
  const dod = Number(input.battery_dod) || 0.8;
  const safety = Number(input.inverter_safety_factor) || 1.25;
  const panelW = Number(input.panel_wattage) || 550;
  const backupHours = Number(input.backup_hours) || 0;
  const nightLoad = Number(input.night_load_watt) || 0;

  const totalDailyWh = items.reduce((s, i) => s + i.daily_wh, 0);
  const peakLoadWatt = items.reduce((s, i) => s + i.total_watt, 0);
  const dailyKwh = totalDailyWh / 1000;

  const solarKw = sun > 0 && eff > 0 ? dailyKwh / sun / eff : 0;
  const panelQty = panelW > 0 ? Math.ceil((solarKw * 1000) / panelW) : 0;
  const inverterKw = (peakLoadWatt * safety) / 1000;
  const batteryKwh = dod > 0 ? (nightLoad * backupHours) / 1000 / dod : 0;
  const monthlyGen = solarKw * sun * 30 * eff;

  return {
    items,
    peak_sun_hours: sun,
    system_efficiency: eff,
    battery_dod: dod,
    inverter_safety_factor: safety,
    panel_wattage: panelW,
    backup_hours: backupHours,
    night_load_watt: nightLoad,
    total_daily_kwh: round(dailyKwh),
    peak_load_watt: round(peakLoadWatt),
    recommended_solar_kw: round(solarKw),
    recommended_panel_qty: panelQty,
    recommended_inverter_kw: round(inverterKw),
    recommended_battery_kwh: round(batteryKwh),
    estimated_monthly_generation_kwh: round(monthlyGen)
  };
}

function quotationTotals(items, discountAmount, taxPercent) {
  const lines = (items || []).map((i) => {
    const qty = Number(i.quantity) || 0;
    const price = Number(i.unit_price) || 0;
    const cost = Number(i.unit_cost) || 0;
    return {
      product_id: i.product_id || null,
      description: i.description,
      unit: i.unit || 'pcs',
      quantity: qty,
      unit_price: price,
      unit_cost: cost,
      line_total: round(qty * price)
    };
  });

  const subtotal = round(lines.reduce((s, i) => s + i.line_total, 0));
  const discount = round(Number(discountAmount) || 0);
  const taxable = Math.max(subtotal - discount, 0);
  const taxPct = Number(taxPercent) || 0;
  const taxAmount = round((taxable * taxPct) / 100);
  const grandTotal = round(taxable + taxAmount);
  const totalCost = round(lines.reduce((s, i) => s + i.quantity * i.unit_cost, 0));
  const margin = round(grandTotal - taxAmount - totalCost);

  return { lines, subtotal, discount, taxPct, taxAmount, grandTotal, totalCost, margin };
}

module.exports = { calculate, quotationTotals, round };
