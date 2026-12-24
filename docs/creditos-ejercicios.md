# Créditos de las imágenes de ejercicios

Las animaciones GIF y sus versiones WebP de respaldo incorporadas mediante URL en FitLog provienen de **Open Exercises Dataset**, de Laurent Wu:

- Repositorio: https://github.com/laurentwu/open-exercises-dataset
- Licencia de datos y medios: Creative Commons Attribution 4.0 International (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/
- Revisión fijada para las URL de medios: 02e4fd1a676455a4a7624d8d2d96cb8e2fd59e70
- Archivos utilizados: `media/<exercise-id>.gif` y `media/<exercise-id>.webp`.

Atribución: “Open Exercises Dataset by Laurent Wu, licensed under CC BY 4.0”.

Las imágenes existentes de `public/catalogo/` se mantienen como respaldo local. Las imágenes personales guardadas por cada usuario siguen teniendo prioridad. Los GIF se sirven desde el repositorio original y requieren conexión a Internet; cuando el GIF no carga, FitLog intenta el WebP de la misma fuente y después la imagen local antigua, si existe.

La asociación entre los identificadores numéricos de FitLog y los identificadores del dataset se mantiene en `src/core/datos/ejercicios-media.ts`.
