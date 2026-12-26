# De la primera llamada a un asistente funcionando

[English](client-guide.md) · **Español**

Un solo servidor atiende a muchos negocios, y la base de datos los mantiene separados. Lo que cambia de uno a otro es su asistente, sus documentos y a qué está conectado.

## 1. Qué preguntar

| Pregunta | Qué decide |
|---|---|
| ¿Por dónde te escriben o llaman: página, WhatsApp, Telegram, teléfono? | [Canales](channels.md), y [su teléfono paso a paso](phone-setup.es.md) |
| ¿Qué 20 preguntas contestas todos los días? | Las primeras [evaluaciones](evals.md), escritas antes que el asistente |
| ¿Dónde están escritas hoy las respuestas? | Los documentos. Lo que no está escrito, el asistente no lo dice |
| ¿Qué puede hacer: dar un precio, tomar un pedido, agendar? | Sus herramientas, y quién aprueba cada una |
| ¿Qué va siempre a una persona? | `handoff` en su [configuración](../agents/support/blueprint.ts) |
| ¿Quiénes son el equipo y en qué horario están? | Las personas del panel, con su rol |
| ¿Qué calendario, CRM o contabilidad usas? | [Conexiones](connectors.md) |
| ¿Cuánto puede costar la IA en un día? | El presupuesto diario del negocio |

## 2. De lo que pide a dónde va

Baja por la lista y quédate con el primero que encaje.

| El cliente pide | Es | Dónde |
|---|---|---|
| Otras respuestas, precios u horarios | Un documento | El panel, sin programador |
| Otro tono, idioma o regla para pasar a una persona | Una versión nueva del asistente | Su configuración |
| Que haga algo en un sistema suyo | Una herramienta, o una conexión que ya existe | [Crear una herramienta](agent-engine.md#create-a-tool), [catálogo](connectors.md#catalog) |
| Un asistente para otro trabajo | Un agente nuevo | [`npm run new:agent`](new-agent.md) |
| Leer otro tipo de documento | Un archivo | [Agregar un tipo de documento](new-document-type.md) |
| Otro modelo, canal o CRM | Un adaptador que pase las pruebas comunes | `packages/models`, `packages/channels`, `packages/connectors` |

**Una regla de dinero, identidad o permisos va en código, nunca en una frase del prompt.**

## 3. El orden que funciona

1. **Instálalo** en un servidor: [guía de instalación](deploy.md). Arranca con el modelo falso, que no cuesta nada.
2. **Carga los documentos** y haz las 20 preguntas en el panel. Lo que falla casi siempre es un documento que no lo dice.
3. **Escribe esas preguntas como evaluaciones.** Desde ahí, cada cambio muestra si algo empeoró.
4. **Conecta una sola cosa**: el calendario o el CRM. No todo el primer día.
5. **Enciende el modelo real** con un presupuesto diario bajo y repite las evaluaciones.
6. **Ábrelo primero al equipo**, en una página privada. Después a los clientes, en un canal.

## 4. Antes de que lo usen los clientes

- [ ] Dice que es un asistente de IA, y pedir una persona funciona.
- [ ] Alguien del equipo ve lo que lo espera y recibe el aviso.
- [ ] Dice que no sabe cuando un documento no lo dice.
- [ ] Lo que cuesta dinero o cambia algo pide un sí.
- [ ] Hay presupuesto diario, y otro límite en el panel del proveedor de IA.
- [ ] La [copia de la base de datos](deploy.md#copies) se restauró una vez en otra máquina.
- [ ] El negocio leyó y aprobó sus primeros mensajes.

## 5. Cómo crece

Más negocios, más agentes y más mensajes no necesitan código: se agregan procesos, que no comparten nada en memoria. La tabla está en [Scaling](architecture.md#scaling), y lo que aguantó una máquina, en [Load](load.md).

- **Un negocio que cambia su asistente** conserva como estaban las conversaciones abiertas. Quien escriba después de seis horas recibe el nuevo.
- **Varios números de WhatsApp** pueden llevar al mismo asistente.
- **Lo que no se probó con cuentas reales** está anotado en [Conexiones](connectors.md#to-check-with-a-real-account), [Canales](channels.md) y [Proveedores](providers.md). Reserva un día para eso.
