# Consignes pour Claude

## Git, CI et livraison

Regle de Jamal (25/10/2026), prioritaire sur le flux par defaut de l'app (worktree, branche
`claude/*`, PR). Copie de ses consignes globales, que les sessions cloud ne chargent pas :
elle doit figurer dans le CLAUDE.md de chaque depot.

- **Trunk-based** : commit sur `main` (depuis un worktree : `git fetch`, rebase si
  `origin/main` a avance, `git push origin HEAD:main`). Pas de PR sauf demande explicite.
  Branche de session supprimee apres fusion.
- **Un go = livre** : un go sur un changement vaut commit + fusion sur `main` + push, en une
  fois. Ne jamais redemander pour le push ni pour la fusion. Sans go : commiter, puis
  demander le go en une question. Une publication (tag de version, release, Marketplace)
  reste a part : go explicite.
- Une PR qui existe quand meme (session cloud, Dependabot) se fusionne dans le tour du go,
  jamais laissee en attente d'une relance.
- **Valider en local**, pas sur GitHub Actions : `npm test` tourne contre une fausse API, sans
  cle ni reseau. Pas de CI sur les pushes ; `ci.yml` (Linux et Windows, Node 24) se lance a
  la main (`workflow_dispatch`) avant une release. Regrouper les commits avant de pousser.
- **Chaque version publiee a son tag et sa release GitHub** (regle du 22/11/2026). Ici, tag
  annote `vX.Y.Z`, avec le `v` : exception a la regle `X.Y.Z` decidee par Jamal le 20/12/2026
  pour les GitHub Actions, comme `pdfkiln/setup` et la doc de GitHub. Pousse par sa ref
  (`git push origin refs/tags/vX.Y.Z`, jamais `--tags`) ; `release.yml` cree la release, dont
  le texte reprend l'entree du CHANGELOG mot pour mot, puis deplace le tag `vX` sur la
  version. Procedure complete : README, section Releasing.
- **Depot suivi en « Watch → All Activity »** (regle du 10/12/2026).

## Ce depot

- GitHub Action officielle de l'API Obsignus : action JavaScript (`runs.using: node24`),
  servie par GitHub depuis le tag ou le commit que le workflow nomme. Pas de paquet npm
  (`"private": true`).
- Aucune dependance : le runner execute les sources telles quelles, sans `node_modules` ni
  build. `src/zip.js` reprend celui de `obsignus/mcp` : une correction s'y reporte.
- Un tag de version publie (`v1.0.0`) ne se deplace pas : une correction sort dans une
  nouvelle version. Seul le tag de la version majeure (`v1`) suit, deplace par `release.yml`.
- Fiche du Marketplace (https://github.com/marketplace/actions/obsignus, publiee le
  20/12/2026) : le README de `main` et `action.yml`. Une release creee par `release.yml` y
  apparait d'elle-meme (constate le 25/12/2026 avec la v1.0.1) : rien a cocher, donc pas de
  code 2FA a demander a Jamal. Seule la premiere a demande la case « Publish this Action to
  the GitHub Marketplace » : categories Security et Publishing, contact de securite
  contact@obsignus.com (celui du security.txt du site, jamais l'adresse personnelle que GitHub
  preremplit).
- Essai reel avant une release : `e2e.yml` du depot prive `obsignus/action-test`, lance a la
  main, avec la cle de test de son secret `OBSIGNUS_API_KEY` (posee par Jamal).
- Jamais de cle live ni d'appel a l'API de production depuis les tests ou un essai : un
  horodatage live consomme un vrai jeton. Un essai de bout en bout se fait contre une
  instance locale du site, ou sur un runner GitHub avec une cle de test, en le moins de runs
  possible (les depots prives sont factures a la minute).
- Textes publics en anglais (README, `action.yml`, CHANGELOG) : guillemets courbes, ni
  « ... » ni tiret cadratin, orthographe britannique. Aucun prix ; le prestataire n'est
  jamais nomme : « a qualified trust service provider under the EU eIDAS regulation » ;
  « the document does not have to leave the runner » ; un horodatage n'est pas une
  signature. `test/metadata.test.js` en verifie une partie.
