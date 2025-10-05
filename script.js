// script.js
// Replace DEMO_KEY with your own NASA API key for higher rate limits.
const NASA_API_KEY = "hsB4V95f6wCz2dxurTCJit1kYcb3GHxZXT3Vd1p0"; // <- get a key at https://api.nasa.gov/ (replace this)
const NEO_SEARCH_URL = "https://api.nasa.gov/neo/rest/v1/neo/browse"; // NeoWs endpoints used below
const NEO_LOOKUP = "https://api.nasa.gov/neo/rest/v1/neo/"; // lookup by id: /neo/{id}?api_key=...
const SBDB_CAD = "https://ssd-api.jpl.nasa.gov/cad"; // JPL SSD Close-Approach Data API base

// UI elements
const searchInput = document.getElementById("searchInput");
const searchBtn = document.getElementById("searchBtn");
const asteroidSelect = document.getElementById("asteroidSelect");
const details = document.getElementById("details");
const simulateBtn = document.getElementById("simulateBtn");
const resultsDiv = document.getElementById("results");
const svgContainer = d3.select("#svgContainer");

// inputs
const latEl = document.getElementById("lat");
const lonEl = document.getElementById("lon");
const velEl = document.getElementById("velocity");
const densityEl = document.getElementById("density");
const angleEl = document.getElementById("angle");
const targetEl = document.getElementById("target");

// Hold current asteroid object
let currentAsteroid = null;

// Helper: fetch JSON with error handling
async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} - ${res.statusText}`);
  }
  return res.json();
}

// Search NASA NeoWs by simple query: we'll call the browse endpoint then filter locally.
// (NeoWs has search endpoints; for simplicity we use browse + filter.)
searchBtn.addEventListener("click", async () => {
  const q = searchInput.value.trim();
  if (!q) return alert("Enter a search term");
  asteroidSelect.innerHTML = "<option>Searching…</option>";
  try {
    // fetch browse (page 0, 20 items)
    const url = `https://api.nasa.gov/neo/rest/v1/neo/browse?size=20&page=0&api_key=${NASA_API_KEY}`;
    const json = await fetchJson(url);

    // filter by name or designation
    const matches = json.near_earth_objects.filter(n =>
      n.name.toLowerCase().includes(q.toLowerCase()) ||
      (n.designation && n.designation.toLowerCase().includes(q.toLowerCase()))
    );

    asteroidSelect.innerHTML = "";
    if (matches.length === 0) {
      asteroidSelect.innerHTML = "<option>No results — try a different term</option>";
      details.textContent = "No asteroid selected.";
      currentAsteroid = null;
      return;
    }

    matches.forEach(a => {
      const opt = document.createElement("option");
      opt.value = a.id;
      opt.textContent = `${a.name} — est. diameter ${(a.estimated_diameter.meters.estimated_diameter_max | 0)} m`;
      asteroidSelect.appendChild(opt);
    });

    // select first by default and load details
    asteroidSelect.selectedIndex = 0;
    loadAsteroid(matches[0].id);
  } catch (err) {
    asteroidSelect.innerHTML = "<option>Error</option>";
    details.textContent = `Error fetching NASA data: ${err.message}`;
  }
});

asteroidSelect.addEventListener("change", (e) => {
  const id = e.target.value;
  if (id) loadAsteroid(id);
});

async function loadAsteroid(id) {
  try {
    details.textContent = "Loading asteroid details…";
    const url = `${NEO_LOOKUP}${id}?api_key=${NASA_API_KEY}`;
    const json = await fetchJson(url);
    currentAsteroid = json;
    // display key properties
    const dmin = json.estimated_diameter.meters.estimated_diameter_min.toFixed(1);
    const dmax = json.estimated_diameter.meters.estimated_diameter_max.toFixed(1);
    const hazardous = json.is_potentially_hazardous_asteroid ? "YES" : "no";
    const closeApproaches = json.close_approach_data?.slice(0,5).map(c => {
      return `${c.close_approach_date} @ ${c.relative_velocity.kilometers_per_second} km/s (${c.orbiting_body})`;
    }).join("\n");

    details.textContent = `Name: ${json.name}
NASA JPL id: ${json.id}
Est diameter: ${dmin} m — ${dmax} m
Potentially hazardous: ${hazardous}
Absolute magnitude H: ${json.absolute_magnitude_h}
Recent close approaches:
${closeApproaches || "none listed"}`;

    // set default velocity from first close approach if available
    if (json.close_approach_data && json.close_approach_data.length) {
      const v = Number(json.close_approach_data[0].relative_velocity.kilometers_per_second);
      if (v) velEl.value = v.toFixed(1);
    }

  } catch (err) {
    details.textContent = `Error loading asteroid: ${err.message}`;
  }
}

// Simulation math (simple, order-of-magnitude approximate formulas)

/*
  Inputs:
   - diameter_m (m)
   - density_g_cm3 -> kg/m3
   - velocity_kms -> m/s
   - angle_deg (deg from horizontal)
   - lat/lon not used for physics but used to position on viz
   Returns:
   - kinetic energy (J) and in megatons TNT (1 megaton TNT = 4.184e15 J)
   - approximate crater diameter (simple scaling law)
   - airburst or ground impact judgement (very rough)
   - blast radius (scaled formula)
*/

function simulateImpact(params) {
  const { diameter_m, density_g_cm3, velocity_kms, angle_deg, target } = params;
  const radius = diameter_m / 2;
  const density = density_g_cm3 * 1000; // g/cm3 -> kg/m3
  const volume = (4/3) * Math.PI * Math.pow(radius, 3);
  const mass = density * volume; // kg
  const velocity = velocity_kms * 1000; // m/s
  const ke = 0.5 * mass * velocity * velocity; // Joules

  const megatons = ke / 4.184e15;

  // Simple airburst/ground rule-of-thumb:
  // If diameter < ~35 m and atmosphere brakes it — assume airburst
  const airburst = diameter_m < 35;

  // Empirical crater diameter (simple scaling): transient crater diameter approx:
  // D_crater ~ k * ( (mass)^(1/3) * velocity^(2/3) ) ; we'll use a tuned coefficient for order-of-magnitude.
  const D_crater_m = 0.07 * Math.pow(mass, 1/3) * Math.pow(velocity, 2/3);

  // Blast radius (severe damage) scaling from megatons: R_km ~ 2 * (megatons)^(1/3)
  const R_severe_km = 2 * Math.pow(megatons, 1/3);
  const R_moderate_km = 4 * Math.pow(megatons, 1/3);
  const R_light_km = 8 * Math.pow(megatons, 1/3);

  return {
    mass,
    ke,
    megatons,
    airburst,
    D_crater_m,
    R_severe_km,
    R_moderate_km,
    R_light_km
  };
}

// Visualize: simple world rect with circle centered where lat/lon map to x/y (equirectangular)
function drawVisualization(lat = 0, lon = 0, sim = null) {
  svgContainer.selectAll("*").remove();
  const width = svgContainer.node().clientWidth;
  const height = svgContainer.node().clientHeight;

  const svg = svgContainer.append("svg")
    .attr("width", "100%").attr("height", "100%")
    .attr("viewBox", `0 0 ${width} ${height}`);

  // draw faint world rectangle & meridians (schematic)
  svg.append("rect").attr("x",0).attr("y",0).attr("width",width).attr("height",height).attr("fill","transparent");

  // Convert lat/lon to x,y (equirectangular)
  const x = ( (lon + 180) / 360 ) * width;
  const y = ( (90 - lat) / 180 ) * height;

  // base marker
  svg.append("circle").attr("cx",x).attr("cy",y).attr("r",6).attr("fill","#ffb86b").attr("opacity",0.9);

  if (!sim) return;

  // scale radii to pixels
  const pxPerKm = Math.min(width, height) / 360; // arbitrary scaling for display
  const severeR = sim.R_severe_km * pxPerKm;
  const modR = sim.R_moderate_km * pxPerKm;
  const lightR = sim.R_light_km * pxPerKm;

  svg.append("circle").attr("cx",x).attr("cy",y).attr("r",lightR).attr("fill","none").attr("stroke","#fca5a5").attr("stroke-width",2).attr("stroke-opacity",0.35);
  svg.append("circle").attr("cx",x).attr("cy",y).attr("r",modR).attr("fill","none").attr("stroke","#fb7185").attr("stroke-width",2).attr("stroke-opacity",0.45);
  svg.append("circle").attr("cx",x).attr("cy",y).attr("r",severeR).attr("fill","none").attr("stroke","#ef4444").attr("stroke-width",2).attr("stroke-opacity",0.6);

  svg.append("text").attr("x",x+10).attr("y",y-10).text(`Severe radius ≈ ${sim.R_severe_km.toFixed(2)} km`).attr("font-size","12px").attr("fill","#ffd7d3");
  svg.append("text").attr("x",x+10).attr("y",y+6).text(`Crater ≈ ${ (sim.D_crater_m/1000).toFixed(3) } km`).attr("font-size","12px").attr("fill","#ffd7d3");
}

// Run simulation handler
simulateBtn.addEventListener("click", async () => {
  // Get diameter: if asteroid selected, use its estimated diameter average; otherwise use user input (?) - asteroid required ideally
  if (!currentAsteroid) return alert("Please select an asteroid first (search -> select).");

  const dMin = currentAsteroid.estimated_diameter.meters.estimated_diameter_min;
  const dMax = currentAsteroid.estimated_diameter.meters.estimated_diameter_max;
  const diameter_m = (dMin + dMax) / 2;

  const params = {
    diameter_m,
    density_g_cm3: Number(densityEl.value) || 2.6,
    velocity_kms: Number(velEl.value) || 17,
    angle_deg: Number(angleEl.value) || 45,
    target: targetEl.value
  };

  const sim = simulateImpact(params);

  // Display numeric results
  const megatons = sim.megatons;
  const text = `
Asteroid: ${currentAsteroid.name} (est. diameter ${(diameter_m).toFixed(1)} m)
Mass ≈ ${(sim.mass).toExponential(3)} kg
Kinetic energy ≈ ${(sim.ke).toExponential(3)} J = ${megatons.toFixed(3)} megatons TNT
Estimated transient crater diameter ≈ ${(sim.D_crater_m/1000).toFixed(3)} km
Airburst likely: ${sim.airburst ? "yes (small object may explode in atmosphere)" : "no (ground impact likely)"}
Severe damage radius ≈ ${sim.R_severe_km.toFixed(2)} km
Moderate damage radius ≈ ${sim.R_moderate_km.toFixed(2)} km
Light damage radius ≈ ${sim.R_light_km.toFixed(2)} km
`;
  resultsDiv.textContent = text;

  // visualize at given lat/lon
  const lat = Number(latEl.value) || 0;
  const lon = Number(lonEl.value) || 0;
  drawVisualization(lat, lon, sim);
});


// On load: initial empty viz
drawVisualization(0,0,null);

// A note: you can expand the app to query the JPL SSD 'cad' endpoint for close-approach lists
// Example (not used automatically here):
// fetch(`https://ssd-api.jpl.nasa.gov/cad.api?des=433&dist-max=0.05&api_key=${NASA_API_KEY}`)
