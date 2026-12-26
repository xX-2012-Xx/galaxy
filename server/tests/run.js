'use strict';

/* Запуск всех серверных тестов: node server/tests/run.js */
require('./rng.test.js');
require('./world.test.js');
require('./snapshot.test.js');
require('./determinism.test.js');
require('./live.test.js');
require('./prehistory.test.js');
require('./crisis.test.js');
require('./migrations.test.js');
require('./resources.test.js');
require('./fuzz.test.js');
require('./architecture.test.js');
require('./commands.test.js');
require('./cli.test.js');

require('./_harness.js').run();
