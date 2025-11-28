// --- 1. CAPAS BASE ---
const cartoLight = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OSM &copy; CARTO',
    subdomains: 'abcd',
    maxZoom: 20
});
const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
});
const esriSatellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri'
});
const cartoDark = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OSM &copy; CARTO',
    subdomains: 'abcd',
    maxZoom: 20
});

// --- 2. INICIALIZAR MAPA ---
const map = L.map('map', {
    center: [16.7530, -93.1155], // Tuxtla
    zoom: 13,
    layers: [cartoLight]
});

const baseMaps = {
    "Mapa Claro (Default)": cartoLight,
    "OpenStreetMap": osm,
    "Satélite (Esri)": esriSatellite,
    "Mapa Oscuro": cartoDark
};
L.control.layers(baseMaps).addTo(map);
map.zoomControl.setPosition('topright');

// Variables
let isochroneLayer;
let poiLayer; 
let currentGeoJSON = null; 
const apiKey = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6IjY1YzQ1YmZiZmQ4MTRhNGQ4Y2JmMjJhYWE4NGRhZmJmIiwiaCI6Im11cm11cjY0In0='; 

// --- FUNCIÓN: OBTENER ISÓCRONAS ---
async function getIsochrone(lat, lng) {
    if(poiLayer) map.removeLayer(poiLayer);
    document.getElementById('poi-results-container').style.display = 'none';

    // --- CAMBIO: LEER RADIO BUTTON EN LUGAR DE SELECT ---
    const profile = document.querySelector('input[name="transport-mode"]:checked').value;

    const url = `https://api.openrouteservice.org/v2/isochrones/${profile}`;

    const body = {
        "locations": [[lng, lat]], 
        "range": [300, 600, 900, 1200], 
        "range_type": "time"
    };

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': apiKey,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body)
        });

        if (!response.ok) throw new Error(`Error: ${response.status}`);

        const geojson = await response.json();
        currentGeoJSON = geojson; 

        drawIsochrone(geojson);
        calculateStats(geojson);

    } catch (error) {
        console.error(error);
        alert('Hubo un error al conectar con la API de rutas.');
    }
}

// --- FUNCIÓN: DIBUJAR MAPA ---
function drawIsochrone(geojson) {
    if (isochroneLayer) map.removeLayer(isochroneLayer);

    isochroneLayer = L.geoJSON(geojson, {
        style: function(feature) {
            const val = feature.properties.value;
            let color = '#333'; 
            if (val === 300) color = '#2ecc71';
            else if (val === 600) color = '#f1c40f';
            else if (val === 900) color = '#e67e22';
            else if (val === 1200) color = '#e74c3c';

            return { color: color, weight: 2, opacity: 1, fillOpacity: 0.4 };
        }
    }).addTo(map);

    map.fitBounds(isochroneLayer.getBounds());
    map.closePopup();
}

// --- FUNCIÓN: CALCULAR ESTADÍSTICAS ---
function calculateStats(geojson) {
    document.getElementById('results').style.display = 'block';
    geojson.features.forEach(feature => {
        const areaSqMeters = turf.area(feature); 
        const areaSqKm = (areaSqMeters / 1000000).toFixed(2);
        const val = feature.properties.value;
        if (val === 300) document.getElementById('area-5').innerText = areaSqKm;
        else if (val === 600) document.getElementById('area-10').innerText = areaSqKm;
        else if (val === 900) document.getElementById('area-15').innerText = areaSqKm;
        else if (val === 1200) document.getElementById('area-20').innerText = areaSqKm;
    });
}

// --- FUNCIÓN: ANÁLISIS OVERPASS ---
async function analyzePOIs() {
    if (!currentGeoJSON) { alert("Primero genera una isócrona."); return; }

    const checkboxes = document.querySelectorAll('.poi-checkbox:checked');
    if (checkboxes.length === 0) { alert("Selecciona al menos una categoría."); return; }

    const btn = document.getElementById('btn-analyze');
    btn.innerText = "⏳ Buscando lugares...";
    btn.disabled = true;

    const bbox = turf.bbox(currentGeoJSON);
    const bboxStr = `${bbox[1]},${bbox[0]},${bbox[3]},${bbox[2]}`;
    let queryNodes = "";
    let categoryMap = {}; 

    checkboxes.forEach(box => {
        const [key, value] = box.value.split('=');
        const label = box.getAttribute('data-label');
        queryNodes += `node["${key}"="${value}"](${bboxStr});`;
        categoryMap[box.value] = { label: label, count: 0 };
    });

    const query = `[out:json][timeout:25];(${queryNodes});out body;`;

    try {
        const response = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: query });
        const data = await response.json();
        const osmPoints = data.elements;
        const pointsGeoJSON = osmPoints.map(p => turf.point([p.lon, p.lat], { ...p.tags }));
        const pointsCollection = turf.featureCollection(pointsGeoJSON);
        const searchPolygon = currentGeoJSON.features.find(f => f.properties.value === 1200) || currentGeoJSON.features[currentGeoJSON.features.length - 1];
        const pointsInside = turf.pointsWithinPolygon(pointsCollection, searchPolygon);

        pointsInside.features.forEach(feature => {
            const props = feature.properties;
            for (let catKey in categoryMap) {
                const [key, value] = catKey.split('=');
                if (props[key] === value) {
                    categoryMap[catKey].count++;
                    feature.properties.uiLabel = categoryMap[catKey].label;
                }
            }
        });
        displayResults(pointsInside, categoryMap);
    } catch (error) {
        console.error(error);
        alert("Error consultando Overpass API.");
    } finally {
        btn.innerText = "Analizar Selección";
        btn.disabled = false;
    }
}

// --- FUNCIÓN: MOSTRAR RESULTADOS POI ---
function displayResults(featureCollection, categoryMap) {
    if (poiLayer) map.removeLayer(poiLayer);
    poiLayer = L.geoJSON(featureCollection, {
        pointToLayer: function (feature, latlng) {
            return L.circleMarker(latlng, { radius: 6, fillColor: "#3498db", color: "#fff", weight: 1, opacity: 1, fillOpacity: 0.8 });
        },
        onEachFeature: function (feature, layer) {
            let name = feature.properties.name || "Sin nombre";
            let type = feature.properties.uiLabel || "Lugar";
            layer.bindPopup(`<b>${type}</b><br>${name}`);
        }
    }).addTo(map);

    const container = document.getElementById('poi-results-container');
    const list = document.getElementById('poi-breakdown');
    const header = document.getElementById('poi-total-header');
    
    list.innerHTML = ""; 
    let totalFound = featureCollection.features.length;
    header.innerText = `✅ Total encontrados: ${totalFound}`;

    for (let key in categoryMap) {
        const item = categoryMap[key];
        if (item.count > 0) {
            const li = document.createElement('li');
            li.innerHTML = `<span>${item.label}</span> <span class="total-count">${item.count}</span>`;
            list.appendChild(li);
        }
    }
    if (totalFound === 0) list.innerHTML = "<li>No se encontraron resultados.</li>";
    container.style.display = 'block';
}

// --- FUNCIÓN: EXPORTAR KML ---
function downloadKML() {
    if (!currentGeoJSON) { alert("⚠️ No hay datos para descargar."); return; }
    try {
        const kmlString = tokml(currentGeoJSON, { documentName: "Isocronas_Tuxtla", name: "value", description: "value" });
        const blob = new Blob([kmlString], { type: "application/vnd.google-earth.kml+xml" });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        const date = new Date().toISOString().slice(0,10);
        link.download = `Isocrona_${date}.kml`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    } catch (error) {
        console.error("Error al exportar KML:", error);
        alert("Hubo un error al generar el archivo KML.");
    }
}

// --- EVENTOS ---
map.on('click', function(e) {
    L.popup().setLatLng(e.latlng).setContent('Calculando alcance...').openOn(map);
    getIsochrone(e.latlng.lat, e.latlng.lng);
});

L.Control.geocoder({
    defaultMarkGeocode: false,
    position: 'topright',
    placeholder: 'Buscar lugar...',
    errorMessage: 'No encontrado'
}).on('markgeocode', function(e) {
    const lat = e.geocode.center.lat;
    const lng = e.geocode.center.lng;
    map.setView([lat, lng], 14);
    L.popup().setLatLng(e.geocode.center).setContent('<b>' + e.geocode.name + '</b>').openOn(map);
    getIsochrone(lat, lng);
}).addTo(map);

// --- TOGGLE MÓVIL ---
const toggleBtn = document.getElementById('toggle-btn');
const mainPanel = document.getElementById('main-panel');

toggleBtn.addEventListener('click', () => {
    mainPanel.classList.toggle('collapsed');
    if (mainPanel.classList.contains('collapsed')) {
        toggleBtn.innerText = '▲'; 
    } else {
        toggleBtn.innerText = '▼'; 
    }
});