const kunnaService = require(
    '../services/kunna.service'
);

const sampleService = require(
    '../services/sample.service'
);

function health(req, res) {

    res.status(200).json({
        status: 'ok',
        service: 'acquisition-service'
    });
}

async function createSample(req, res) {

    try {

        // Obtener la muestra completa desde KUNNA
        const sampleData = await kunnaService.acquireSample();

        // Almacenar la muestra
        const sample = await sampleService.saveSample(sampleData);

        // Construir la respuesta según el contrato
        res.status(201).json({
            dataId: sample._id,
            features: sample.features,
            featureCount: sample.featureCount,
            createdAt: sample.createdAt
        });

    } catch (error) {

        console.error(error);

        // Contrato: 504 si la API externa no responde a tiempo,
        // 502 si la API externa falla o devuelve datos inválidos,
        // 500 para errores internos (configuración, MongoDB...).
        const errorMessage = error?.message || '';

        const status = errorMessage === 'KUNNA_TIMEOUT'
            ? 504
            : errorMessage.startsWith('KUNNA_')
                ? 502
                : 500;

        const message = status === 504
            ? 'External API timeout'
            : status === 502
                ? 'External API error'
                : 'Internal server error';

        res.status(status).json({ message });
    }
}

module.exports = {
    health,
    createSample
};