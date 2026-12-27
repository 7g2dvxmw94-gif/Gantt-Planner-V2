/* 043 — Une couleur est un code #rrggbb, même par l'API
   (e2e/tests/couleurs-hexadecimales.spec.js).

   LE DÉFAUT (lu dans la base le 26/12/2026) : tasks.color,
   resources.color et projects.color sont du texte libre, sans
   contrainte. L'application écrit ces couleurs :
     - dans des propriétés CSS (barres et jalons du Gantt :
       style.background = couleur) ; une « couleur » comme url(…) y est
       une valeur valide, que le navigateur de chaque membre ouvrant le
       projet va charger (adresse IP, heure de lecture) ;
     - dans des attributs style de chaînes HTML (infobulle, exports) :
       l'échappement empêche d'en sortir, pas d'y ajouter d'autres
       déclarations (position, recouvrement de la page).
   Un éditeur écrit les tâches et les ressources de ses projets par
   l'API ; une ressource se voit aussi dans les projets qui l'empruntent.

   LA CORRECTION : la base n'accepte qu'un code #rrggbb, ou NULL. C'est
   la seule forme que l'application produit (sélecteurs, palettes,
   imports MS Project et Excel). L'import JSON, qui recopie le fichier,
   ramène côté client toute autre valeur à la couleur par défaut, et
   l'écriture en base fait de même (js/utils.js, couleurHex) : la
   contrainte ne fait échouer aucune écriture de l'application.

   Relevé avant application : aucune couleur hors de cette forme dans
   les trois tables (projets : toutes NULL). */

alter table public.tasks
    add constraint tasks_color_hex check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.resources
    add constraint resources_color_hex check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.projects
    add constraint projects_color_hex check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');
