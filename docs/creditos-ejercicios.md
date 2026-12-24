# Créditos de las imágenes y fichas de ejercicios

Las animaciones GIF y los datos técnicos de ejercicios utilizados por FitLog provienen de **Open Exercises Dataset**, de Laurent Wu:

- Repositorio: https://github.com/laurentwu/open-exercises-dataset
- Catálogo: https://laurentwu.github.io/open-exercises-dataset/
- Licencia: Creative Commons Attribution 4.0 International (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/
- Revisión fijada para las URL de medios: 02e4fd1a676455a4a7624d8d2d96cb8e2fd59e70
- GIF: `media/<exercise-id>.gif`
- Datos técnicos: `exercises/<exercise-id>.json`
- Pasos y consejos: `locales/en/exercises/<exercise-id>.json`

Atribución: “Open Exercises Dataset by Laurent Wu, licensed under CC BY 4.0”.

FitLog busca una animación GIF correspondiente al identificador del ejercicio. No utiliza imágenes WebP estáticas como respaldo. Si no existe una coincidencia en el dataset, se muestra un marcador vacío. Las imágenes personales que el usuario haya cargado conservan prioridad sobre el catálogo.

Las fichas técnicas se cargan desde el catálogo inglés del dataset e incluyen músculos, equipamiento, mecánica, lateralidad, variaciones, pasos y consejos cuando esos datos están disponibles. Los campos que duplican el registro habitual de FitLog se omiten.
