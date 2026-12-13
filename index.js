require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL }));
app.use(express.json());

app.use('/usuarios', require('./routes/usuarios'));
app.use('/tarefas', require('./routes/tarefas'));

app.listen(process.env.PORT || 3000); 
module.exports = app;