# The Real NCAA Football Top 25

This project is an attempt at reimagining American College Football rankings using an ELO system. This code is provided under the GPLv3 at absolutely no warranty. As long as you give proper credit, feel free to do anything with this code. The main branch of this code is hosted at [this url](https://therealncaaft25.com).

## Planned Features

1. A head-to-head page that calculates the likelihood of one team beating another at any given time.
2. Add a redis cache

## Known Issues

1. Seasons before 2021 not represented.

This is because ncaa-api does not track conference at the time of the season, only current conference. I may have to modify ncaa-api to update this, but for now, this remains a known issue.
