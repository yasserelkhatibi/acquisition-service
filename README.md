# Microservicio de Adquisición de Datos (`acquisition-service`)

**Asignatura:** Sistemas Operativos y Distribuidos  
**Grado:** Ingeniería en Inteligencia Artificial

---

## 1. ¿Qué hace este servicio?
`acquisition-service` es el encargado de **obtener los datos reales de consumo eléctrico** desde una fuente externa (la API de Kunna), construir el vector de 7 características (*features*) que necesita el modelo de predicción y almacenar la muestra en MongoDB.

Expone una API REST en el puerto **`3001`** con dos endpoints:
* `GET /health`: comprueba que el servicio está activo (`{ "status": "ok", "service": "acquisition-service" }`).
* `POST /samples`: adquiere una nueva muestra desde Kunna, la guarda en MongoDB y devuelve `201 Created` con `{ dataId, features, featureCount, createdAt }`.

---

## 2. ¿Cómo lo hace?
Sigue una arquitectura modular por capas (`routes` → `controllers` → `services` → `models`):

1. **Cálculo de ventana temporal (`getTimeRange`):** determina la fecha objetivo de predicción (`hoy` o `mañana` si son las 23:00 o más) y calcula un rango de los últimos 3 días (`[start, end)`).
2. **Consulta a la API externa (`fetchKunna`):** realiza una petición `POST` a `KUNNA_URL` autenticada con la cabecera `x-token-open-api` (`TOKEN`) filtrando por `electricityfacility` y el dispositivo `KUNNA_ALIAS`.
3. **Extracción y formateo de features (`acquireSample`):** extrae los 3 consumos más recientes (`consumo_t`, `consumo_t-1`, `consumo_t-2`) y añade las 4 variables temporales (`hora`, `dia_semana`, `mes`, `dia_mes`) formando el vector sin normalizar de 7 elementos.
4. **Persistencia (`saveSample`):** guarda el documento en MongoDB mediante Mongoose (`Sample.create`) y devuelve su `_id` (`dataId`) junto con las `features`.

---

## 3. Tecnologías utilizadas
* **Runtime:** Node.js (CommonJS)
* **Framework web:** Express (`^5.3.0`)
* **Base de datos y ODM:** MongoDB + Mongoose (`^9.13.2`)
* **Configuración:** `dotenv` (`^18.0.10`) mediante variables de entorno (`PORT`, `MONGO_URI`, `KUNNA_URL`, `TOKEN`, `KUNNA_ALIAS`, `NODE_TLS_REJECT_UNAUTHORIZED`)
* **Contenerización:** Docker (`Dockerfile` basado en `node:22-bookworm-slim`) y Docker Compose

---

## 4. Relación con el resto del proyecto
Dentro de la arquitectura distribuida de 3 microservicios:
* **Recibe peticiones de:** `orquestator-service` (que llama a `POST http://acquisition-service:3001/samples` al ejecutar el flujo completo).
* **Se conecta con:**
  * La **API externa de Kunna** para obtener las mediciones reales.
  * **MongoDB** (`mongodb://mongodb:27017/prediction` en Docker) para persistir las muestras adquiridas.
* **Entrega datos a:** `orquestator-service`, que reenvía el vector `features` y el `dataId` obtenido hacia `prediction-service` para realizar la inferencia.

---

## 5. Diagramas de Arquitectura y Flujo

### Flujo interno de adquisición (`POST /samples`)

```mermaid
sequenceDiagram
    autonumber
    participant Orq as orquestator-service
    participant Ctrl as acquisition.controller
    participant KunnaSrv as kunna.service
    participant KunnaAPI as API Externa Kunna
    participant SampleSrv as sample.service
    participant DB as MongoDB

    Orq->>Ctrl: POST /samples
    Ctrl->>KunnaSrv: acquireSample()
    KunnaSrv->>KunnaSrv: getTimeRange() (ventana de 3 días)
    KunnaSrv->>KunnaAPI: POST /measurements (x-token-open-api)
    KunnaAPI-->>KunnaSrv: Registros de consumo
    KunnaSrv-->>Ctrl: { features[7], featureCount, ... }
    Ctrl->>SampleSrv: saveSample(sampleData)
    SampleSrv->>DB: Sample.create(sampleData)
    DB-->>SampleSrv: Documento guardado (_id)
    SampleSrv-->>Ctrl: sample
    Ctrl-->>Orq: 201 Created { dataId, features, featureCount, createdAt }
```

### Posición en el sistema distribuido

```mermaid
flowchart LR
    Orq["orquestator-service (:8080)"] -->|POST /samples| Acq["acquisition-service (:3001)"]
    Acq -->|POST consulta| Kunna["API Kunna"]
    Acq -->|Guarda muestra| Mongo[("MongoDB (:27017)")]
```
