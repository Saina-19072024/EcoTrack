/**
 * Documented Carbon Emission Factors and Calculation Engine
 *
 * Units: All outputs are in kilograms of CO2 equivalent (kg CO2e).
 * Sources:
 *  - Transportation: UK DEFRA / DESNZ Greenhouse Gas Conversion Factors & US EPA Emission Factors Hub
 *  - Electricity: IEA World & Regional Grid Carbon Intensity Averages (kg CO2e / kWh)
 *  - Water: UK DEFRA Water Supply & Wastewater Treatment Factors (kg CO2e / liter)
 *  - Waste: US EPA WARM Model & DEFRA Waste Disposal Factors (kg CO2e / kg)
 */

const EMISSION_FACTORS = {
  transportation: {
    label: 'Transportation',
    unit: 'km',
    factorUnit: 'kg CO2e / km',
    source: 'UK DEFRA & US EPA Transport Conversion Factors',
    vehicles: {
      car: {
        label: 'Passenger Car',
        fuels: {
          petrol: { label: 'Petrol / Gasoline', factor: 0.192 },
          diesel: { label: 'Diesel', factor: 0.171 },
          hybrid: { label: 'Hybrid (HEV)', factor: 0.109 },
          electric: { label: 'Battery Electric (EV)', factor: 0.053 },
          cng: { label: 'Compressed Natural Gas (CNG)', factor: 0.145 }
        }
      },
      motorcycle: {
        label: 'Motorcycle / Scooter',
        fuels: {
          petrol: { label: 'Petrol', factor: 0.103 },
          electric: { label: 'Electric Scooter', factor: 0.028 }
        }
      },
      bus: {
        label: 'Public Bus',
        fuels: {
          diesel: { label: 'Diesel Transit Bus', factor: 0.089 },
          cng: { label: 'CNG Transit Bus', factor: 0.068 },
          electric: { label: 'Electric Bus', factor: 0.027 }
        }
      },
      train: {
        label: 'Rail / Metro / Train',
        fuels: {
          electric: { label: 'Electric Rail / Metro', factor: 0.035 },
          diesel: { label: 'Diesel Rail', factor: 0.072 }
        }
      },
      flight: {
        label: 'Commercial Flight',
        fuels: {
          jet_fuel: { label: 'Aviation Jet Fuel (Short/Med Haul)', factor: 0.255 }
        }
      },
      bicycle: {
        label: 'Bicycle',
        fuels: {
          none: { label: 'Human Powered (Zero Direct Emissions)', factor: 0.0 }
        }
      },
      walking: {
        label: 'Walking',
        fuels: {
          none: { label: 'Human Powered (Zero Direct Emissions)', factor: 0.0 }
        }
      }
    }
  },

  electricity: {
    label: 'Electricity',
    unit: 'kWh',
    factorUnit: 'kg CO2e / kWh',
    source: 'IEA Global & Grid Generation Carbon Intensity Factors',
    sources: {
      grid_standard: { label: 'Standard Grid Mix (Global Avg)', factor: 0.475 },
      coal_heavy: { label: 'Coal-Heavy Grid', factor: 0.820 },
      natural_gas: { label: 'Natural Gas Dominant Grid', factor: 0.410 },
      mixed_renewable: { label: 'High-Renewable Utility Plan', factor: 0.180 },
      solar_rooftop: { label: 'Rooftop Solar PV (Lifecycle)', factor: 0.045 }
    }
  },

  water: {
    label: 'Water Consumption',
    unit: 'liters',
    factorUnit: 'kg CO2e / liter',
    source: 'UK DEFRA Water Supply & Wastewater Treatment + Heating Energy',
    usageTypes: {
      standard: { label: 'Standard Cold Supply & Treatment', factor: 0.000344 },
      heated: { label: 'Hot / Heated Water Usage', factor: 0.004200 },
      rainwater_recycled: { label: 'Recycled / Rainwater Harvested', factor: 0.000080 }
    }
  },

  waste: {
    label: 'Waste Generation',
    unit: 'kg',
    factorUnit: 'kg CO2e / kg',
    source: 'US EPA WARM & DEFRA Waste Management Factors',
    categories: {
      general_landfill: { label: 'General Municipal Landfill', factor: 0.450 },
      food_organic: { label: 'Food & Organic (Landfill)', factor: 0.620 },
      plastic: { label: 'Plastic Waste (Landfill)', factor: 0.580 },
      paper_cardboard: { label: 'Paper & Cardboard (Mixed)', factor: 0.210 },
      glass_metal: { label: 'Glass & Metal (Mixed)', factor: 0.090 },
      ewaste: { label: 'Electronic Waste (E-Waste)', factor: 0.890 },
      composted: { label: 'Organic Waste (Composted)', factor: 0.040 },
      recycled: { label: 'Sorted Recycling', factor: 0.025 }
    }
  }
};

function roundKg(value) {
  return Math.round(value * 10000) / 10000;
}

function calculateTransportationEmission({ vehicleType, fuelType, distanceKm }) {
  const vehicle = EMISSION_FACTORS.transportation.vehicles[vehicleType];
  if (!vehicle) {
    throw new Error(`Unsupported vehicle type: ${vehicleType}`);
  }
  const fuel = vehicle.fuels[fuelType];
  if (!fuel) {
    const validFuels = Object.keys(vehicle.fuels).join(', ');
    throw new Error(`Unsupported fuel type "${fuelType}" for ${vehicle.label}. Valid options: ${validFuels}`);
  }
  const distance = Number(distanceKm);
  if (!Number.isFinite(distance) || distance < 0 || distance > 100000) {
    throw new Error('Distance must be a valid number between 0 and 100,000 km.');
  }

  const co2eKg = roundKg(distance * fuel.factor);
  return {
    co2eKg,
    factor: fuel.factor,
    unit: 'kg CO2e',
    factorUnit: 'kg CO2e / km',
    formula: `${distance} km × ${fuel.factor} kg CO2e/km = ${co2eKg.toFixed(3)} kg CO2e`,
    breakdown: {
      vehicleLabel: vehicle.label,
      fuelLabel: fuel.label,
      inputValue: distance,
      inputUnit: 'km',
      emissionFactor: fuel.factor,
      factorUnit: 'kg CO2e/km',
      co2eKg
    }
  };
}

function calculateElectricityEmission({ kwh, sourceType = 'grid_standard' }) {
  const source = EMISSION_FACTORS.electricity.sources[sourceType];
  if (!source) {
    throw new Error(`Unsupported electricity source type: ${sourceType}`);
  }
  const usage = Number(kwh);
  if (!Number.isFinite(usage) || usage < 0 || usage > 1000000) {
    throw new Error('Electricity consumption must be a valid number between 0 and 1,000,000 kWh.');
  }

  const co2eKg = roundKg(usage * source.factor);
  return {
    co2eKg,
    factor: source.factor,
    unit: 'kg CO2e',
    factorUnit: 'kg CO2e / kWh',
    formula: `${usage} kWh × ${source.factor} kg CO2e/kWh = ${co2eKg.toFixed(3)} kg CO2e`,
    breakdown: {
      sourceLabel: source.label,
      inputValue: usage,
      inputUnit: 'kWh',
      emissionFactor: source.factor,
      factorUnit: 'kg CO2e/kWh',
      co2eKg
    }
  };
}

function calculateWaterEmission({ liters, usageType = 'standard' }) {
  const usageConfig = EMISSION_FACTORS.water.usageTypes[usageType];
  if (!usageConfig) {
    throw new Error(`Unsupported water usage type: ${usageType}`);
  }
  const volume = Number(liters);
  if (!Number.isFinite(volume) || volume < 0 || volume > 10000000) {
    throw new Error('Water consumption must be a valid number between 0 and 10,000,000 liters.');
  }

  const co2eKg = roundKg(volume * usageConfig.factor);
  return {
    co2eKg,
    factor: usageConfig.factor,
    unit: 'kg CO2e',
    factorUnit: 'kg CO2e / liter',
    formula: `${volume} L × ${usageConfig.factor} kg CO2e/L = ${co2eKg.toFixed(4)} kg CO2e`,
    breakdown: {
      usageLabel: usageConfig.label,
      inputValue: volume,
      inputUnit: 'liters',
      emissionFactor: usageConfig.factor,
      factorUnit: 'kg CO2e/L',
      co2eKg
    }
  };
}

function calculateWasteEmission({ category, weightKg }) {
  const wasteConfig = EMISSION_FACTORS.waste.categories[category];
  if (!wasteConfig) {
    throw new Error(`Unsupported waste category: ${category}`);
  }
  const weight = Number(weightKg);
  if (!Number.isFinite(weight) || weight < 0 || weight > 100000) {
    throw new Error('Waste weight must be a valid number between 0 and 100,000 kg.');
  }

  const co2eKg = roundKg(weight * wasteConfig.factor);
  return {
    co2eKg,
    factor: wasteConfig.factor,
    unit: 'kg CO2e',
    factorUnit: 'kg CO2e / kg',
    formula: `${weight} kg × ${wasteConfig.factor} kg CO2e/kg = ${co2eKg.toFixed(3)} kg CO2e`,
    breakdown: {
      categoryLabel: wasteConfig.label,
      inputValue: weight,
      inputUnit: 'kg',
      emissionFactor: wasteConfig.factor,
      factorUnit: 'kg CO2e/kg',
      co2eKg
    }
  };
}

module.exports = {
  EMISSION_FACTORS,
  calculateTransportationEmission,
  calculateElectricityEmission,
  calculateWaterEmission,
  calculateWasteEmission
};
