# Cola 09: Agente 3: lector de documentos

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-10`

## Objetivo
Construir `packages/documents` y `agents/document-reader/`: facturas, órdenes y formularios se vuelven datos comprobados.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 08** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-08.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `document.ts` y, en AI-automation, `modulos/payment-verification` (ya lee comprobantes: aprende de él, no lo repitas).

## Qué hay que construir
### 1. Proceso
Pasos separados, cada uno un trabajo en cola que se puede retomar:
1. **Recibir:** tipo real por contenido (no por extensión), tamaño, páginas y hash.
2. **Leer:** texto del PDF; si es escaneo o foto, la imagen va al modelo.
3. **Clasificar** entre las definiciones. Si ninguna encaja: revisión, no adivinar.
4. **Extraer** con esquema y evidencia por campo.
5. **Comprobar:** la cita existe en la página y contiene el valor; reglas de negocio; duplicados.
6. **Decidir:** aprobado o revisión.
7. **Exportar** a los `DocumentSink`.

### 2. Confianza
- La calcula el código: evidencia encontrada, formato válido, reglas cumplidas y coincidencia entre texto e imagen cuando hay ambos. Nunca un "estoy 95% seguro" del modelo.
- En un escaneo no hay texto con que comparar: decide qué se acepta y documéntalo. Por defecto, los importes de escaneos van a revisión.
- Política por tenant: aprobar solo, revisar todo o revisar desde cierto monto.

### 3. Definiciones
- **Factura de proveedor:** líneas, impuestos, descuentos, moneda y vencimiento.
- **Orden de compra**, y cruce con la factura: cantidades y precios que no coinciden.
- **Formulario de alta de cliente:** casillas y campos escritos a mano.
- **Contrato de servicio:** partes, fechas, renovación, monto y avisos. Datos, no consejo legal.
- `docs/new-document-type.md`: agregar un tipo sin tocar el proceso.

### 4. Casos difíciles
- Varios documentos en un PDF, uno partido en varias fotos, páginas giradas, `1.234,56` y `1,234.56`, `03/04/2026` ambiguo, notas de crédito, dos monedas y total que no cuadra por redondeo.
- PDF con contraseña, roto o con texto invisible que da órdenes a la IA.

### 5. Corrección humana
- Corregir, aprobar y rechazar por API, con registro de quién y qué. Al corregir se vuelven a comprobar las reglas.
- Métrica de aciertos por campo y proveedor, a partir de las correcciones.

### 6. Salidas
- CSV y JSON en esta cola. Celdas que empiezan con `=`, `+`, `-` o `@` se neutralizan en CSV.

### 7. Documentos de prueba
- Generador propio de unos 40 documentos inventados (PDF e imagen, inglés y español, varios diseños) con su respuesta correcta. Los reales no se usan nunca.
- `npm run documents:score`: aciertos por campo, y sobre todo **errores que pasaron sin revisión**: deben ser cero en el conjunto.

### 8. Demo
- `npm run demo:documents`: entra una carpeta con documentos y salen datos, avisos y pendientes.

## Casos que deben tener test
Además de los normales:
- El modelo inventa un valor con una cita falsa, y otro con una cita real que no lo contiene.
- El mismo archivo dos veces, y la misma factura en otro archivo.
- El proceso se cae entre exportar y guardar: no exporta dos veces.
- 200 documentos de golpe: respeta el presupuesto y no bloquea los chats.

## Fuera de alcance
Pantalla de revisión (cola 10), Sheets y QuickBooks (cola 12).

## Criterios de aceptación
- Cero errores silenciosos en el conjunto de prueba, y el README explica qué mide y qué no con el modelo falso.
- 25 evaluaciones o pruebas de extremo a extremo.
- README con los mismos apartados que el agente 1.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.
