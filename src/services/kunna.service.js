const DEFAULT_KUNNA_URL = 'https://api.kunna.io/openapi/measurements/query/data';

// Tiempo máximo de espera para la API externa (ms)
const KUNNA_TIMEOUT_MS = Number(process.env.KUNNA_TIMEOUT_MS) || 15000;

/**
 * Calcula el rango temporal [start, end) y la fecha objetivo de predicción.
 * Si son las 23:00 o más, se predice mañana; si no, hoy.
 */
function getTimeRange(now = new Date()) {
    const target = new Date(Date.UTC(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        0, 0, 0, 0
    ));

    if (now.getHours() >= 23) {
        target.setUTCDate(target.getUTCDate() + 1);
    }

    const end = new Date(target);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 3);

    return {
        start,
        end,
        predictionDate: target
    };
}

/**
 * Llama a la OpenAPI de KUNNA para el rango [timeStart, timeEnd].
 */
async function fetchKunna(timeStart, timeEnd) {
    const url = process.env.KUNNA_URL || DEFAULT_KUNNA_URL;
    const token = process.env.TOKEN;
    const alias = process.env.KUNNA_ALIAS;

    if (!token || !alias) {
        throw new Error('Missing TOKEN or KUNNA_ALIAS environment variables');
    }

    const headers = {
        'Content-Type': 'application/json',
        'x-token-open-api': token
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        filters: [
            { field: 'magnitude', values: ['electricityfacility'] },
            { field: 'device_id', values: [alias] }
        ],
        options: {
            limit: 4000
        }
    };

    let response;

    try {
        response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(KUNNA_TIMEOUT_MS)
        });
    } catch (error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
            throw new Error('KUNNA_TIMEOUT');
        }
        throw new Error(`KUNNA_UNREACHABLE:${error.message}`);
    }

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    let json;

    try {
        json = await response.json();
    } catch (error) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    if (!Array.isArray(json?.data?.records)) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    return json.data;
}

/**
 * Extrae, transforma y ordena cronológicamente (más reciente primero) las 3 medidas.
 */
function processMeasurements(data) {
    const records = data?.records;
    if (!Array.isArray(records)) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    const measurements = records
        .map(record => ({
            timestamp: new Date(record.timestamp),
            consumption: Number(record.value)
        }))
        .filter(m => !Number.isNaN(m.timestamp.getTime()) && Number.isFinite(m.consumption))
        .sort((a, b) => b.timestamp - a.timestamp);

    if (measurements.length < 3) {
        throw new Error(`KUNNA_INSUFFICIENT_DATA: expected at least 3 measurements, got ${measurements.length}`);
    }

    return measurements.slice(0, 3);
}

/**
 * Construye el vector de 7 características respetando el contrato con prediction-service
 * y la numeración de Python/Pandas (Lunes=0..Domingo=6, Mes=1..12).
 */
function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getUTCHours();
    const dia_semana = (predictionDate.getUTCDay() + 6) % 7;
    const mes = predictionDate.getUTCMonth() + 1;
    const dia_mes = predictionDate.getUTCDate();

    return [
        consumo_t,
        consumo_t_1,
        consumo_t_2,
        hora,
        dia_semana,
        mes,
        dia_mes
    ];
}

/**
 * Adquiere los datos de KUNNA y devuelve la muestra completa lista para persistir.
 */
async function acquireSample() {
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);
    const measurements = processMeasurements(data);
    const features = buildFeatures(measurements, timeRange.predictionDate);

    return {
        source: 'KUNNA',
        deviceId: process.env.KUNNA_ALIAS,
        magnitude: 'electricityfacility',
        metric: 'kWh',
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements,
        features,
        featureCount: features.length
    };
}

module.exports = {
    getTimeRange,
    fetchKunna,
    processMeasurements,
    buildFeatures,
    acquireSample
};
