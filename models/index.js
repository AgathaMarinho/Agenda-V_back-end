const bcrypt = require('bcrypt');
const { DataTypes } = require('sequelize');
const sequelize = require('../db');

const usuario = sequelize.define('usuario', {
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  nome: { type: DataTypes.STRING(50), allowNull: false, validate: { len: [2, 50] } },
  email: {
    type: DataTypes.STRING(255),
    allowNull: false,
    unique: true,
    validate: { isEmail: true },
    set(valor) {
      this.setDataValue(
        'email',
        typeof valor === 'string' ? valor.trim().toLowerCase() : valor
      );
    },
  },
  senha: { type: DataTypes.STRING(255), allowNull: false },
  tipo: {
    type: DataTypes.STRING(10),
    allowNull: false,
    defaultValue: 'comum',
    validate: { isIn: [['comum', 'admin']] },
  },
  versao_token: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0
  },
  reset_codigo_hash: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  reset_expira_em: {
    type: DataTypes.DATE,
    allowNull: true
  },
  reset_tentativas: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0
  },
  tarefas_concluidas: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0
  },
  criado_em: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: sequelize.literal('now()')
  },
}, {
  tableName: 'usuario',
  timestamps: false
});

usuario.addHook('beforeSave', async (u) => {
  if (u.changed('senha')) {
    u.senha = await bcrypt.hash(u.senha, 12);
  }
});

// fazer = importante + urgente | agendar = importante + não urgente
// delegar = urgente + não importante | eliminar = nem um nem outro
const QUADRANTES = ['fazer', 'agendar', 'delegar', 'eliminar'];

const tarefa = sequelize.define('tarefa', {
  id: {
    type: DataTypes.BIGINT,
    primaryKey: true,
    autoIncrement: true
  },
  titulo: {
    type: DataTypes.STRING(50),
    allowNull: false,
    validate: { len: [2, 50] }
  },
  descricao: {
    type: DataTypes.STRING(1000),
    validate: { len: [0, 1000] }
  },
  agendado_para: {
    type: DataTypes.DATE
  },
  // Matriz de Eisenhower. NULL = ainda não classificada.
  quadrante: {
    type: DataTypes.STRING(10),
    allowNull: true,
    validate: { isIn: [QUADRANTES] }
  },
}, {
  tableName: 'tarefa',
  timestamps: false
});

const fk = {
  name: 'usr_id',
  allowNull: false
};

usuario.hasMany(tarefa, {
  foreignKey: fk,
  onDelete: 'CASCADE'
});

tarefa.belongsTo(usuario, {
  foreignKey: fk
});

module.exports = { usuario, tarefa, QUADRANTES };