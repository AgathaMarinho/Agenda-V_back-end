const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const { DataTypes } = require('sequelize');
const sequelize = require('./db');

const usuario = sequelize.define('usuario', {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    nome: { type: DataTypes.STRING(50), allowNull: false, validate: { len: [2, 50] } },
    email: { type: DataTypes.STRING(255), allowNull: false, unique: true, validate: { isEmail: true } },
    senha: { type: DataTypes.STRING(255), allowNull: false },
    criado_em: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal('now()') },
}, { tableName: 'usuario', timestamps: false });

usuario.addHook('beforeSave', async (u) => {
    if (u.changed('senha')) {
        u.senha = await bcrypt.hash(u.senha, 12);
    }
});

const tarefa = sequelize.define('tarefa', {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    titulo: { type: DataTypes.STRING(50), allowNull: false, validate: { len: [2, 50] } },
    descricao: { type: DataTypes.STRING(1000), validate: { len: [0, 1000] } },
    agendado_para: { type: DataTypes.DATE }, // vira TIMESTAMPTZ no Postgres
}, { tableName: 'tarefa', timestamps: false });

// tarefa.usr_id <=> usuario.id
const fk = { name: 'usr_id', allowNull: false };
usuario.hasMany(tarefa, { foreignKey: fk, onDelete: 'CASCADE' });
tarefa.belongsTo(usuario, { foreignKey: fk });

const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL }));
app.use(express.json());

app.get('/usuarios', async (req, res) => {
    try {
        res.json(await usuario.findAll({ attributes: ['id', 'nome'] }));
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao consultar o banco' });
    }
});

sequelize.sync().catch(console.error);

app.listen(process.env.PORT || 3000);
module.exports = app;