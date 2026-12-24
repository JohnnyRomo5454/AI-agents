# Servicios de precio fijo

[In English](servicios.md)

Los precios y plazos son **un punto de partida sugerido, no datos de mercado**: compáralos con ofertas parecidas antes de publicar.

**En todos los paquetes:** español, inglés o ambos; primero una demo con datos inventados; los casos de prueba se corren con el modelo de IA real antes del primer cliente; una guía corta y 14 días de correcciones.

**En ninguno:** asesoría legal (grabación de llamadas, consentimiento, protección de datos), pagos, ni las cuentas y el consumo de terceros, que el cliente paga directamente.

**Sé franco con cada cliente:** los asistentes están probados con un modelo falso y sustitutos. El primer proyecto de cada tipo incluye además conectar y probar el modelo real y los servicios reales, cosa que todavía no se ha hecho.

## 1. Asistente de web y mensajería

| Nivel | Alcance | No incluye | Plazo | USD |
|---|---|---|---|---|
| Starter | Chat en una web que contesta con hasta 20 documentos y pasa a una persona | Apps de mensajería, CRM, pedidos | 1 semana | 600 |
| Standard | Starter + solicitudes al CRM tras un sí, consulta de pedidos o visitas, panel del equipo | WhatsApp, un CRM sin API | 2 semanas | 1,500 |
| Advanced | Standard + WhatsApp o Telegram, reglas y tono propios, casos de prueba propios | Plantillas de WhatsApp (no construidas), registro de usuarios | 4 semanas | 3,000 |

## 2. Recepcionista telefónico

La conexión con la plataforma de voz (Retell o Vapi) **no está terminada**: el primer proyecto la incluye, y solo una llamada real la demuestra.

| Nivel | Alcance | No incluye | Plazo | USD |
|---|---|---|---|---|
| Starter | Contesta, dice que es una IA, responde con documentos y toma recados | Agendar | 3 semanas | 1,500 |
| Standard | Starter + agendar, mover y cancelar en un calendario, pasar a una persona | Un segundo calendario, llamadas salientes | 4 semanas | 3,000 |
| Advanced | Standard + urgencias a quien está de guardia, registros al CRM, llamadas de prueba propias | Llamadas salientes, guardar el audio | 6 semanas | 5,000 |

## 3. Lector de documentos

| Nivel | Alcance | No incluye | Plazo | USD |
|---|---|---|---|---|
| Starter | Un tipo de documento en PDF con texto, revisión, exportación CSV | Escaneos y fotos, programas contables | 1 semana | 800 |
| Standard | Hasta 3 tipos, escaneos y fotos, reglas del negocio, Google Sheets o webhook | Programas contables | 2 semanas | 2,000 |
| Advanced | Hasta 6 tipos, QuickBooks como facturas sin pagar, exactitud medida con una muestra del cliente | Pagar nada, declarar impuestos | 4 semanas | 4,000 |

## 4. El sistema completo

| Nivel | Alcance | No incluye | Plazo | USD |
|---|---|---|---|---|
| Starter | Asistente de web + lector de documentos, un panel | Teléfono | 3 semanas | 2,500 |
| Standard | Starter + recepcionista telefónico | Apps de mensajería | 6 semanas | 5,500 |
| Advanced | Standard + WhatsApp y el seguimiento de [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) | Lo que excluye cada uno | 8 semanas | 9,000 |

## Lo que el cliente paga cada mes a terceros

| A quién | Por qué | Cuánto |
|---|---|---|
| Proveedor de IA | Cada conversación y documento | Ver abajo. Mídelo con el tráfico del cliente: el panel suma el costo y un límite diario lo frena |
| Servidor y Postgres | Que funcione | Depende del alojamiento elegido: su precio se mira antes de empezar. [Una máquina aguantó 500 conversaciones simuladas a la vez](../docs/load.md) |
| Plataforma de voz y número | Minutos y la línea | La tarifa vigente del proveedor, que se mira antes de empezar. El panel no cuenta los minutos |
| WhatsApp (Meta) | Mensajes | La tarifa vigente de Meta, que se mira antes de empezar |
| Google, QuickBooks | Suscripciones del cliente | Lo que el cliente ya paga |

**Modelo de IA, como estimación.** [El ejemplo calculado](../docs/providers.md#what-a-client-costs-in-a-month) con Claude da unos **$108 al mes por 1,000 conversaciones** de 6 llamadas cada una, o sea unos $32 por 300. Otros proveedores de esa tabla salen más baratos, con precios que no se pudieron comprobar en sus páginas. Los tamaños son supuestos, no mediciones de un modelo real.

**Documentos.** El [modelo falso estima](../agents/document-reader/README.md#costs) unos 700 tokens leídos y 380 escritos para una factura de una página. Un modelo real usará más, sobre todo con imágenes: mídelo antes de cotizar.
