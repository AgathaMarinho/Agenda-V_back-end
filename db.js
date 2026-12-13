require('dotenv').config();
const { Sequelize } = require('sequelize');
const pg = require('pg');

module.exports = new Sequelize(process.env.DATABASE_URL, {
  dialect: 'postgres',
  dialectModule: pg,
  dialectOptions: { ssl: { require: true } },
});