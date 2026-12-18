/**
 * EcoTrack Sustainability Scoring & AI Recommendation Engine
 *
 * Strictly analyzes actual SQLite records for the active user—no hardcoded or fake AI insights.
 */

function round2(n) {
  return Math.round(n * 100) / 100;
}

function daysBetweenInclusive(startDate, endDate) {
  const s = new Date(`${startDate}T00:00:00Z`);
  const e = new Date(`${endDate}T00:00:00Z`);
  const diff = Math.round((e - s) / 86400000) + 1;
  return Math.max(1, diff);
}

/**
 * Compute Sustainability Score (0-100) and breakdown from actual user records.
 */
function computeSustainabilityScore({
  user,
  transportRecords,
  electricityRecords,
  waterRecords,
  wasteRecords,
  recent7DaysTotal,
  prior7DaysTotal
}) {
  const allDates = new Set();
  for (const r of [...transportRecords, ...electricityRecords, ...waterRecords, ...wasteRecords]) {
    allDates.add(r.record_date);
  }

  const totalRecords =
    transportRecords.length + electricityRecords.length + waterRecords.length + wasteRecords.length;

  if (totalRecords === 0) {
    return {
      score: null,
      grade: 'N/A',
      status: 'No Data Yet',
      dailyAverageKg: 0,
      targetDailyKg: user.daily_target_kg || 10,
      factors: {
        intensityScore: 0,
        lowCarbonMobilityShare: 0,
        wasteDiversionRate: 0,
        cleanEnergyShare: 0,
        trendDeltaPct: 0
      },
      summary: 'Add transportation, electricity, water, or waste entries to compute your real-time sustainability score.'
    };
  }

  const sortedDates = Array.from(allDates).sort();
  const activeSpanDays = daysBetweenInclusive(sortedDates[0], sortedDates[sortedDates.length - 1]);
  // Use active logged days or span capped reasonably so single-day logging isn't distorted
  const denominatorDays = Math.max(allDates.size, Math.min(activeSpanDays, 30));

  const transportCo2 = transportRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const electricityCo2 = electricityRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const waterCo2 = waterRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const wasteCo2 = wasteRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const totalCo2 = transportCo2 + electricityCo2 + waterCo2 + wasteCo2;

  const targetDailyKg = Number(user.daily_target_kg) > 0 ? Number(user.daily_target_kg) : 10.0;
  const dailyAverageKg = totalCo2 / denominatorDays;

  // 1. Emission Intensity Score (0-45 pts): 45 pts if <= target * 0.6, scales down linearly to 0 at target * 2.5
  const ratio = dailyAverageKg / targetDailyKg;
  let intensityScore = 45;
  if (ratio > 0.6) {
    intensityScore = Math.max(0, 45 * (1 - (ratio - 0.6) / 1.9));
  }

  // 2. Low-Carbon Mobility Score (0-20 pts) based on km share on EV/hybrid/transit/bike/walk
  const totalKm = transportRecords.reduce((s, r) => s + r.distance_km, 0);
  const lowCarbonKm = transportRecords
    .filter((r) =>
      ['train', 'bus', 'bicycle', 'walking'].includes(r.vehicle_type) ||
      ['electric', 'hybrid', 'none'].includes(r.fuel_type)
    )
    .reduce((s, r) => s + r.distance_km, 0);
  const lowCarbonMobilityShare = totalKm > 0 ? (lowCarbonKm / totalKm) * 100 : 0;

  // 3. Waste Diversion Score (0-15 pts) based on recycled + composted weight share
  const totalWasteKg = wasteRecords.reduce((s, r) => s + r.weight_kg, 0);
  const divertedWasteKg = wasteRecords
    .filter((r) => ['recycled', 'composted'].includes(r.category))
    .reduce((s, r) => s + r.weight_kg, 0);
  const wasteDiversionRate = totalWasteKg > 0 ? (divertedWasteKg / totalWasteKg) * 100 : 0;

  // 4. Clean Electricity Score (0-10 pts)
  const totalKwh = electricityRecords.reduce((s, r) => s + r.kwh, 0);
  const weightedCleanKwh = electricityRecords.reduce((s, r) => {
    if (r.source_type === 'solar_rooftop') return s + r.kwh * 1.0;
    if (r.source_type === 'mixed_renewable') return s + r.kwh * 0.75;
    if (r.source_type === 'natural_gas') return s + r.kwh * 0.4;
    if (r.source_type === 'grid_standard') return s + r.kwh * 0.3;
    return s;
  }, 0);
  const cleanEnergyShare = totalKwh > 0 ? (weightedCleanKwh / totalKwh) * 100 : 0;

  // Scale available category quality points over active categories so unlogged categories don't distort score
  let availableCategoryWeight = 0;
  let earnedCategoryPoints = 0;
  if (totalKm > 0) {
    availableCategoryWeight += 20;
    earnedCategoryPoints += (lowCarbonMobilityShare / 100) * 20;
  }
  if (totalWasteKg > 0) {
    availableCategoryWeight += 15;
    earnedCategoryPoints += (wasteDiversionRate / 100) * 15;
  }
  if (totalKwh > 0) {
    availableCategoryWeight += 10;
    earnedCategoryPoints += (cleanEnergyShare / 100) * 10;
  }

  // 5. Week-over-Week Trend Bonus/Score (0-10 pts when prior week exists)
  let trendDeltaPct = 0;
  let trendWeight = 0;
  let trendPoints = 0;
  if (prior7DaysTotal > 0) {
    trendWeight = 10;
    trendDeltaPct = ((recent7DaysTotal - prior7DaysTotal) / prior7DaysTotal) * 100;
    if (trendDeltaPct <= -15) trendPoints = 10;
    else if (trendDeltaPct < 0) trendPoints = 8;
    else if (trendDeltaPct <= 10) trendPoints = 5;
    else trendPoints = 2;
  }

  const totalPossibleWeight = 45 + availableCategoryWeight + trendWeight;
  const totalEarned = intensityScore + earnedCategoryPoints + trendPoints;
  const rawScore = totalPossibleWeight > 0 ? (totalEarned / totalPossibleWeight) * 100 : 0;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  let grade = 'C';
  let status = 'Moderate Impact';
  if (score >= 85) {
    grade = 'A+';
    status = 'Climate Leader';
  } else if (score >= 75) {
    grade = 'A';
    status = 'Sustainable';
  } else if (score >= 65) {
    grade = 'B';
    status = 'Above Average';
  } else if (score >= 50) {
    grade = 'C';
    status = 'Room to Improve';
  } else if (score >= 35) {
    grade = 'D';
    status = 'High Footprint';
  } else {
    grade = 'F';
    status = 'Action Needed';
  }

  return {
    score,
    grade,
    status,
    dailyAverageKg: round2(dailyAverageKg),
    targetDailyKg: round2(targetDailyKg),
    factors: {
      intensityScore: round2(intensityScore),
      lowCarbonMobilityShare: round2(lowCarbonMobilityShare),
      wasteDiversionRate: round2(wasteDiversionRate),
      cleanEnergyShare: round2(cleanEnergyShare),
      trendDeltaPct: round2(trendDeltaPct)
    },
    summary: `Averaging ${round2(dailyAverageKg)} kg CO2e/day against your ${round2(targetDailyKg)} kg/day target across ${allDates.size} active day(s).`
  };
}

/**
 * AI Sustainability Coach: Generates data-backed, quantified recommendations from real SQLite records.
 */
function generateSustainabilityRecommendations({
  user,
  transportRecords,
  electricityRecords,
  waterRecords,
  wasteRecords,
  recent7DaysTotal,
  prior7DaysTotal
}) {
  const totalRecords =
    transportRecords.length + electricityRecords.length + waterRecords.length + wasteRecords.length;

  if (totalRecords === 0) {
    return {
      analyzedRecords: 0,
      topDriver: null,
      potentialMonthlySavingsKg: 0,
      insightsSummary:
        'No emission records found for the selected filter. Log your transportation, electricity, water, or waste data to generate personalized sustainability coaching.',
      recommendations: []
    };
  }

  const transportCo2 = transportRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const electricityCo2 = electricityRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const waterCo2 = waterRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const wasteCo2 = wasteRecords.reduce((s, r) => s + r.co2e_kg, 0);
  const totalCo2 = transportCo2 + electricityCo2 + waterCo2 + wasteCo2;

  const categories = [
    { key: 'transportation', label: 'Transportation', co2: transportCo2 },
    { key: 'electricity', label: 'Electricity', co2: electricityCo2 },
    { key: 'waste', label: 'Waste', co2: wasteCo2 },
    { key: 'water', label: 'Water', co2: waterCo2 }
  ].sort((a, b) => b.co2 - a.co2);

  const topDriver = categories[0];
  const topDriverShare = totalCo2 > 0 ? round2((topDriver.co2 / totalCo2) * 100) : 0;

  const recommendations = [];

  // 1. Transportation analysis (petrol/diesel car & flight hotspots)
  const highCarbonTrips = transportRecords.filter(
    (r) =>
      (r.vehicle_type === 'car' && ['petrol', 'diesel', 'cng'].includes(r.fuel_type)) ||
      r.vehicle_type === 'flight'
  );
  if (highCarbonTrips.length > 0) {
    const highCarbonKm = highCarbonTrips.reduce((s, r) => s + r.distance_km, 0);
    const highCarbonCo2 = highCarbonTrips.reduce((s, r) => s + r.co2e_kg, 0);
    // Shifting 35% of fossil-fuel car/flight km to electric rail (0.035 kg/km) or EV (0.053 kg/km)
    const shiftKm = highCarbonKm * 0.35;
    const avgCurrentFactor = highCarbonKm > 0 ? highCarbonCo2 / highCarbonKm : 0.192;
    const potentialSavings = Math.max(0, round2(shiftKm * (avgCurrentFactor - 0.035)));

    const carTrips = highCarbonTrips.filter((r) => r.vehicle_type === 'car');
    const shortCarTrips = carTrips.filter((r) => r.distance_km <= 20);

    recommendations.push({
      id: 'transport-mode-shift',
      category: 'transportation',
      priority: highCarbonCo2 / Math.max(totalCo2, 0.01) > 0.35 ? 'high' : 'medium',
      title: 'Shift Fossil-Fuel Trips to Transit, Cycling, or EV',
      evidence: `You logged ${highCarbonTrips.length} fossil-fuel trip(s) totaling ${round2(highCarbonKm)} km and ${round2(highCarbonCo2)} kg CO2e (${
        shortCarTrips.length > 0
          ? `${shortCarTrips.length} of them under 20 km`
          : 'high-intensity travel'
      }).`,
      action:
        shortCarTrips.length > 0
          ? 'Replace 35% of short car commutes (≤ 20 km) with electric metro/bus or cycling, or carpool twice a week.'
          : 'Consolidate long trips and transition 35% of recurring road travel to rail or electric mobility.',
      estimatedSavingsKg: potentialSavings,
      impactLabel: `Save ~${potentialSavings} kg CO2e`
    });
  }

  // 2. Electricity analysis (high kWh or fossil grid source)
  if (electricityRecords.length > 0) {
    const totalKwh = electricityRecords.reduce((s, r) => s + r.kwh, 0);
    const avgKwhPerEntry = totalKwh / electricityRecords.length;
    const gridRecords = electricityRecords.filter((r) =>
      ['grid_standard', 'coal_heavy', 'natural_gas'].includes(r.source_type)
    );
    const gridKwh = gridRecords.reduce((s, r) => s + r.kwh, 0);
    const peakRecord = electricityRecords.reduce(
      (max, r) => (r.kwh > max.kwh ? r : max),
      electricityRecords[0]
    );

    if (gridKwh > 0) {
      const efficiencySavings = round2(electricityCo2 * 0.18);
      recommendations.push({
        id: 'electricity-efficiency',
        category: 'electricity',
        priority: electricityCo2 > transportCo2 || avgKwhPerEntry > 11 ? 'high' : 'medium',
        title: 'Reduce Peak Grid Electricity Load & Standby Draw',
        evidence: `Your ${electricityRecords.length} electricity log(s) total ${round2(totalKwh)} kWh (${round2(electricityCo2)} kg CO2e), peaking at ${peakRecord.kwh} kWh on ${peakRecord.record_date}.`,
        action:
          'Trim HVAC runtime by 1–2°C, use smart power strips for idle workstation loads, and shift laundry/dishwashing to off-peak or green-tariff hours to cut consumption by 18%.',
        estimatedSavingsKg: efficiencySavings,
        impactLabel: `Save ~${efficiencySavings} kg CO2e`
      });
    }

    if (gridKwh > 20) {
      const renewableSwitchSavings = round2(
        gridRecords.reduce((s, r) => s + r.kwh * Math.max(0, r.emission_factor - 0.18), 0)
      );
      if (renewableSwitchSavings > 0.5) {
        recommendations.push({
          id: 'electricity-renewable-tariff',
          category: 'electricity',
          priority: 'medium',
          title: 'Switch to a High-Renewable Utility Plan or Solar',
          evidence: `${round2(gridKwh)} kWh (${round2((gridKwh / totalKwh) * 100)}% of logged electricity) came from standard or fossil-heavy grid power.`,
          action:
            'Enroll in a utility green-energy tariff (0.180 kg CO2e/kWh) or community solar program.',
          estimatedSavingsKg: renewableSwitchSavings,
          impactLabel: `Save ~${renewableSwitchSavings} kg CO2e`
        });
      }
    }
  }

  // 3. Waste analysis (organic & plastic landfill)
  if (wasteRecords.length > 0) {
    const landfillOrganic = wasteRecords.filter((r) => r.category === 'food_organic');
    const landfillPlastic = wasteRecords.filter((r) => r.category === 'plastic');
    const generalLandfill = wasteRecords.filter((r) => r.category === 'general_landfill');
    const totalWasteKg = wasteRecords.reduce((s, r) => s + r.weight_kg, 0);
    const divertedKg = wasteRecords
      .filter((r) => ['composted', 'recycled'].includes(r.category))
      .reduce((s, r) => s + r.weight_kg, 0);

    if (landfillOrganic.length > 0) {
      const organicKg = landfillOrganic.reduce((s, r) => s + r.weight_kg, 0);
      const compostSavings = round2(organicKg * (0.62 - 0.04));
      recommendations.push({
        id: 'waste-compost-organics',
        category: 'waste',
        priority: organicKg >= 2 ? 'high' : 'medium',
        title: 'Compost Food & Organic Waste Instead of Landfilling',
        evidence: `${round2(organicKg)} kg of food/organic waste went to landfill, generating ${round2(organicKg * 0.62)} kg CO2e from methane emissions.`,
        action:
          'Separate kitchen scraps into home or municipal composting (0.040 kg CO2e/kg vs 0.620 kg CO2e/kg in landfill).',
        estimatedSavingsKg: compostSavings,
        impactLabel: `Save ~${compostSavings} kg CO2e`
      });
    }

    if (landfillPlastic.length > 0 || generalLandfill.length > 0) {
      const unrecycledKg = [...landfillPlastic, ...generalLandfill].reduce(
        (s, r) => s + r.weight_kg,
        0
      );
      const recycleSavings = round2(unrecycledKg * 0.5 * (0.48 - 0.025));
      recommendations.push({
        id: 'waste-recycle-diversion',
        category: 'waste',
        priority: 'medium',
        title: 'Boost Plastic & Packaging Recycling Diversion',
        evidence: `${round2(unrecycledKg)} kg of plastic and general landfill waste was logged; current diversion rate is ${round2(
          totalWasteKg > 0 ? (divertedKg / totalWasteKg) * 100 : 0
        )}%.`,
        action:
          'Switch to reusable grocery/water containers and sort clean plastics & cardboard to divert at least 50% from landfill.',
        estimatedSavingsKg: recycleSavings,
        impactLabel: `Save ~${recycleSavings} kg CO2e`
      });
    }
  }

  // 4. Water analysis (heated vs standard volume)
  if (waterRecords.length > 0) {
    const totalLiters = waterRecords.reduce((s, r) => s + r.liters, 0);
    const heatedWater = waterRecords.filter((r) => r.usage_type === 'heated');
    const heatedLiters = heatedWater.reduce((s, r) => s + r.liters, 0);
    const avgPerEntry = totalLiters / waterRecords.length;

    if (heatedLiters > 0 || avgPerEntry > 150) {
      const heatedSavings = round2(heatedLiters * 0.25 * 0.0042);
      const standardSavings = round2((totalLiters - heatedLiters) * 0.2 * 0.000344);
      const totalWaterSavings = round2(heatedSavings + standardSavings);

      recommendations.push({
        id: 'water-heating-conservation',
        category: 'water',
        priority: heatedLiters > 50 ? 'medium' : 'low',
        title: 'Conserve Heated Water & Optimize Household Flow',
        evidence: `Logged ${round2(totalLiters)} L total water (${round2(heatedLiters)} L heated, which carries 12× higher CO2e per liter than cold water).`,
        action:
          'Shorten hot showers by 2 minutes, wash laundry on cold cycles, and install low-flow aerators to cut heated water energy by 25%.',
        estimatedSavingsKg: totalWaterSavings,
        impactLabel: `Save ~${totalWaterSavings} kg CO2e`
      });
    }
  }

  // 5. Week-over-week trend alert
  if (prior7DaysTotal > 0 && recent7DaysTotal > prior7DaysTotal * 1.1) {
    const increasePct = round2(((recent7DaysTotal - prior7DaysTotal) / prior7DaysTotal) * 100);
    const excessKg = round2(recent7DaysTotal - prior7DaysTotal);
    recommendations.push({
      id: 'trend-spike-alert',
      category: topDriver.key,
      priority: 'high',
      title: `Weekly Emissions Up ${increasePct}% vs Prior 7 Days`,
      evidence: `Last 7 days totaled ${round2(recent7DaysTotal)} kg CO2e compared to ${round2(prior7DaysTotal)} kg CO2e the prior week (+${excessKg} kg).`,
      action: `Focus first on ${topDriver.label}, which currently accounts for ${topDriverShare}% of your footprint, to bring daily emissions below your ${user.daily_target_kg} kg/day goal.`,
      estimatedSavingsKg: excessKg,
      impactLabel: `Reclaim ${excessKg} kg CO2e`
    });
  }

  recommendations.sort((a, b) => b.estimatedSavingsKg - a.estimatedSavingsKg);
  const potentialMonthlySavingsKg = round2(
    recommendations.reduce((s, r) => s + r.estimatedSavingsKg, 0)
  );

  return {
    analyzedRecords: totalRecords,
    topDriver: {
      category: topDriver.key,
      label: topDriver.label,
      co2eKg: round2(topDriver.co2),
      sharePct: topDriverShare
    },
    potentialMonthlySavingsKg,
    insightsSummary: `${topDriver.label} is your largest emission source at ${round2(topDriver.co2)} kg CO2e (${topDriverShare}% of total). Acting on the ${recommendations.length} data-backed recommendations below can save an estimated ${potentialMonthlySavingsKg} kg CO2e.`,
    recommendations
  };
}

module.exports = {
  computeSustainabilityScore,
  generateSustainabilityRecommendations
};
